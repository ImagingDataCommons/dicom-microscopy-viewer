/* global Worker, URL */

import { getLoggerOptions, logger, onLoggerConfigChange } from '../logger.js'

// the taskId to assign to the next task added via addTask()
let nextTaskId = 0

// array of queued tasks sorted with highest priority task first
const tasks = []

// array of web workers to dispatch decode tasks to
const webWorkers = []

const defaultConfig = {
  maxWebWorkers: navigator.hardwareConcurrency || 1,
  webWorkerTaskPaths: [],
}

// limit number of web workers to avoid memory problems in certain browsers
defaultConfig.maxWebWorkers = Math.min(defaultConfig.maxWebWorkers, 7)

let config

/**
 * Workers snapshot the logger options in their initialize message, but spawn
 * lazily; forward later log-configuration changes to every spawned worker.
 */
onLoggerConfigChange((loggerOptions) => {
  for (let i = 0; i < webWorkers.length; i++) {
    webWorkers[i].worker.postMessage({
      taskType: 'configureLogger',
      workerIndex: i,
      logger: loggerOptions,
    })
  }
})

const statistics = {
  maxWebWorkers: 0,
  numWebWorkers: 0,
  numTasksQueued: 0,
  numTasksExecuting: 0,
  numTasksCompleted: 0,
  totalTaskTimeInMS: 0,
  totalTimeDelayedInMS: 0,
}

/**
 * Function to start a task on a web worker
 */
function startTaskOnWebWorker() {
  // return immediately if no decode tasks to do
  if (!tasks.length) {
    return
  }

  // look for a web worker that is ready
  for (let i = 0; i < webWorkers.length; i++) {
    if (webWorkers[i].status === 'ready') {
      // mark it as busy so tasks are not assigned to it
      webWorkers[i].status = 'busy'

      // get the highest priority task
      const task = tasks.shift()

      task.start = Date.now()

      // update stats with how long this task was delayed (waiting in queue)
      const end = Date.now()

      statistics.totalTimeDelayedInMS += end - task.added

      // assign this task to this web worker and send the web worker
      // a message to execute it
      webWorkers[i].task = task
      try {
        webWorkers[i].worker.postMessage(
          {
            taskType: task.taskType,
            workerIndex: i,
            data: task.data,
          },
          task.transferList,
        )
      } catch (error) {
        webWorkers[i].task = undefined
        webWorkers[i].status = 'ready'
        task.deferred?.reject?.(error)
        startTaskOnWebWorker()
        return
      }
      statistics.numTasksExecuting++

      return
    }
  }

  // if no available web workers and we haven't started max web workers, start a new one
  if (webWorkers.length < config.maxWebWorkers) {
    spawnWebWorker()
  }
}

/**
 * Function to handle a message from a web worker
 * @param msg
 */
function handleMessageFromWorker(msg) {
  if (msg.data.taskType === 'initialize') {
    webWorkers[msg.data.workerIndex].status = 'ready'
    startTaskOnWebWorker()
  } else {
    const start = webWorkers[msg.data.workerIndex].task.start

    const action = msg.data.status === 'success' ? 'resolve' : 'reject'

    webWorkers[msg.data.workerIndex].task.deferred[action](msg.data.result)

    webWorkers[msg.data.workerIndex].task = undefined

    statistics.numTasksExecuting--
    webWorkers[msg.data.workerIndex].status = 'ready'
    statistics.numTasksCompleted++

    const end = Date.now()

    statistics.totalTaskTimeInMS += end - start

    startTaskOnWebWorker()
  }
}

/**
 * Gets a full href for the microscopy component.
 * This will use the PUBLIC_URL and/or PUBLIC_LIB_URL definitions to create a
 * full path.  If PUBLIC_LIB_URL contains `${component}` then it will be replaced
 * with this component name.
 * Then, the returned href is the PUBLIC_LIB_URL combined with the
 * PUBLIC_URL, combined with the current protocol/use name.
 * As a general model, this means that:
 *   * The base protocol and server/port will come from the `window.location`
 *   * The base path for the application will come from PUBLIC_URL, defaulting to '/'
 *   * The library path will come from PUBLIC_LIB_URL, defaulting to './static/js/'
 * However, each level can specify the full absolute path, replacing the previous
 * items, allowing for distribution of this library to a CDN.
 */
export function getMicroscopyHref(component = 'dicom-microscopy-viewer') {
  // Work around bugs in webpack that don't update the meta url correctly
  const publicUrl = window.PUBLIC_URL || window.config?.path || '/'
  const publicLibUrl =
    window.PUBLIC_LIB_URL || window.config?.publicLibPath || './static/js/'
  const absoluteUrl = new URL(
    publicUrl,
    `${window.location.protocol}//${window.location.host}`,
  ).href
  const microscopyLibUrl = publicLibUrl.replace(/\${component}/, component)
  const libUrl = new URL(microscopyLibUrl, absoluteUrl).href
  return libUrl
}

/**
 * Start a decoding web worker. Bundlers emit the worker of the ES module
 * build. The script builds load it from getMicroscopyHref().
 *
 * @returns {Worker} Web worker
 */
function createWorker() {
  if (!window.PUBLIC_LIB_URL && !window.config?.publicLibPath) {
    try {
      return new Worker(
        new URL('./dataLoader.worker.min.js', import.meta.url),
        { type: 'module' },
      )
    } catch (_error) {
      /** The script builds have no import.meta */
    }
  }
  return new Worker(
    new URL('./dataLoader.worker.min.js', getMicroscopyHref()),
    { type: 'module' },
  )
}

/**
 * Spawns a new web worker
 */
function spawnWebWorker() {
  // prevent exceeding maxWebWorkers
  if (webWorkers.length >= config.maxWebWorkers) {
    return
  }
  const worker = createWorker()
  const webWorker = { worker, status: 'initializing' }
  webWorkers.push(webWorker)
  worker.addEventListener('message', handleMessageFromWorker)
  worker.addEventListener('error', () => {
    /** Once initialized, the worker reports task errors as messages */
    if (webWorker.status !== 'initializing') {
      return
    }
    webWorker.status = 'failed'
    worker.terminate()
    if (webWorkers.every((w) => w.status === 'failed')) {
      const error = new Error('Failed to load the web worker')
      logger.error(error)
      webWorkers.length = 0
      while (tasks.length > 0) {
        tasks.shift().deferred.reject(error)
      }
    }
  })
  worker.postMessage({
    taskType: 'initialize',
    workerIndex: webWorkers.length - 1,
    config: {
      ...config,
      logger: getLoggerOptions(),
    },
  })
}

/**
 * Initialization function for the web worker manager - spawns web workers
 * @param configObject
 */
function initialize(configObject) {
  configObject = configObject || defaultConfig

  // prevent being initialized more than once
  if (config) {
    return
  }

  config = configObject

  config.maxWebWorkers =
    config.maxWebWorkers || navigator.hardwareConcurrency || 1
}

/**
 * Viewers that share this singleton pool. Terminate only when the last one
 * releases — Slim mounts many VolumeImageViewer thumbnails alongside the
 * active slide viewer; cleaning up one must not kill in-flight tile decodes.
 */
let viewerRetainCount = 0

/**
 * Register a viewer that may enqueue decode tasks.
 */
function retain() {
  viewerRetainCount += 1
}

/**
 * Drop a viewer registration; terminate the pool when none remain.
 */
function release() {
  viewerRetainCount = Math.max(0, viewerRetainCount - 1)
  if (viewerRetainCount === 0) {
    terminateAllWebWorkers()
  }
}

/**
 * Terminate all running web workers and reject any queued / in-flight tasks.
 * Prefer {@link release} from viewer cleanup so concurrent viewers stay alive.
 */
function terminateAllWebWorkers() {
  const shutdownError = new Error('Web workers terminated')
  for (let i = 0; i < webWorkers.length; i++) {
    const inFlight = webWorkers[i].task
    if (inFlight?.deferred?.reject) {
      inFlight.deferred.reject(shutdownError)
    }
    webWorkers[i].worker.terminate()
  }
  webWorkers.length = 0
  while (tasks.length > 0) {
    const task = tasks.pop()
    task.deferred?.reject?.(shutdownError)
  }
  config = undefined
}

/**
 * dynamically loads a web worker task
 * @param sourcePath
 * @param taskConfig
 */
function loadWebWorkerTask(sourcePath, taskConfig) {
  // add it to the list of web worker tasks paths so on demand web workers
  // load this properly
  config.webWorkerTaskPaths.push(sourcePath)

  // if a task specific configuration is provided, merge it into the config
  if (taskConfig) {
    config.taskConfiguration = Object.assign(
      config.taskConfiguration,
      taskConfig,
    )
  }

  // tell each spawned web worker to load this task
  for (let i = 0; i < webWorkers.length; i++) {
    webWorkers[i].worker.postMessage({
      taskType: 'loadWebWorkerTask',
      workerIndex: webWorkers.length - 1,
      sourcePath,
      config,
    })
  }
}

/**
 * Function to add a decode task to be performed
 *
 * @param taskType - the taskType for this task
 * @param data - data specific to the task
 * @param priority - optional priority of the task (defaults to 0), > 0 is higher, < 0 is lower
 * @param transferList - optional array of data to transfer to web worker
 *
 * @returns {*}
 */
function addTask(taskType, data, priority = 0, transferList) {
  if (!config) {
    initialize()
  }

  let deferred = {}
  const promise = new Promise((resolve, reject) => {
    deferred = {
      resolve,
      reject,
    }
  })

  // find the right spot to insert this decode task (based on priority)
  let i

  for (i = 0; i < tasks.length; i++) {
    if (tasks[i].priority < priority) {
      break
    }
  }

  const taskId = nextTaskId++

  // insert the decode task at position i
  tasks.splice(i, 0, {
    taskId,
    taskType,
    status: 'ready',
    added: Date.now(),
    data,
    deferred,
    priority,
    transferList,
  })

  // try to start a task on the web worker since we just added a new task and a web worker may be available
  startTaskOnWebWorker()

  return {
    taskId,
    promise,
  }
}

/**
 * Changes the priority of a queued task
 * @param taskId - the taskId to change the priority of
 * @param priority - priority of the task (defaults to 0), > 0 is higher, < 0 is lower
 * @returns boolean - true on success, false if taskId not found
 */
function setTaskPriority(taskId, priority = 0) {
  // search for this taskId
  for (let i = 0; i < tasks.length; i++) {
    if (tasks[i].taskId === taskId) {
      // taskId found, remove it
      const task = tasks.splice(i, 1)[0]

      // set its priority
      task.priority = priority

      // find the right spot to insert this decode task (based on priority)
      for (i = 0; i < tasks.length; i++) {
        if (tasks[i].priority < priority) {
          break
        }
      }

      // insert the decode task at position i
      tasks.splice(i, 0, task)

      return true
    }
  }

  return false
}

/**
 * Cancels a queued task and rejects
 * @param taskId - the taskId to cancel
 * @param reason - optional reason the task was rejected
 * @returns boolean - true on success, false if taskId not found
 */
function cancelTask(taskId, reason) {
  // search for this taskId
  for (let i = 0; i < tasks.length; i++) {
    if (tasks[i].taskId === taskId) {
      // taskId found, remove it
      const [task] = tasks.splice(i, 1)

      task.deferred.reject(reason)

      return true
    }
  }

  return false
}

/**
 * Function to return the statistics on running web workers
 * @returns object containing statistics
 */
function getStatistics() {
  statistics.maxWebWorkers = config.maxWebWorkers
  statistics.numWebWorkers = webWorkers.length
  statistics.numTasksQueued = tasks.length

  return statistics
}

export default {
  initialize,
  loadWebWorkerTask,
  addTask,
  getStatistics,
  setTaskPriority,
  cancelTask,
  webWorkers,
  retain,
  release,
  /** Test helper */
  getRetainCount: () => viewerRetainCount,
  terminateAllWebWorkers,
}
