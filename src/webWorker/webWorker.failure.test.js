import { registerTaskHandler } from './webWorker.js'
import webWorkerManager from './webWorkerManager.js'

jest.mock('../logger.js', () => ({
  configureLogger: jest.fn(),
  getLoggerOptions: () => ({}),
  logger: { debug: jest.fn(), error: jest.fn(), info: jest.fn() },
  onLoggerConfigChange: () => {},
}))

describe('webWorker task failure', () => {
  let postMessage

  beforeEach(() => {
    postMessage = jest.spyOn(self, 'postMessage').mockImplementation(() => {})
  })

  afterEach(() => {
    postMessage.mockRestore()
  })

  it.each([
    [
      'calls the failure callback',
      (_data, _done, fail) => fail(new Error('corrupt data')),
    ],
    [
      'throws',
      () => {
        throw new Error('corrupt data')
      },
    ],
  ])('posts a failed message when the handler %s', (name, _handler) => {
    const taskType = `task that ${name}`
    registerTaskHandler({ taskType, _handler })

    self.onmessage({ data: { taskType, workerIndex: 3, data: {} } })

    expect(postMessage).toHaveBeenCalledTimes(1)
    expect(postMessage).toHaveBeenCalledWith({
      taskType,
      status: 'failed',
      result: 'corrupt data',
      workerIndex: 3,
    })
  })
})

describe('webWorkerManager task failure', () => {
  const originalWorker = global.Worker
  let workers

  beforeEach(() => {
    workers = []
    global.Worker = class {
      constructor() {
        this.postMessage = jest.fn()
        this.terminate = jest.fn()
        workers.push(this)
      }

      addEventListener(_type, listener) {
        this.reply = (data) => listener({ data: { workerIndex: 0, ...data } })
      }
    }
    webWorkerManager.initialize({ maxWebWorkers: 1, webWorkerTaskPaths: [] })
  })

  afterEach(() => {
    webWorkerManager.terminateAllWebWorkers()
    global.Worker = originalWorker
  })

  it('rejects the task and gives the worker the next one', async () => {
    const taskType = 'decodeAndTransformTask'
    const first = webWorkerManager.addTask(taskType, { frame: 1 })
    const second = webWorkerManager.addTask(taskType, { frame: 2 })
    expect(workers).toHaveLength(1)
    const [worker] = workers
    worker.reply({ taskType: 'initialize', status: 'success' })
    expect(worker.postMessage.mock.lastCall[0].data).toEqual({ frame: 1 })

    worker.reply({ taskType, status: 'failed', result: 'corrupt data' })
    await expect(first.promise).rejects.toBe('corrupt data')
    expect(worker.postMessage.mock.lastCall[0].data).toEqual({ frame: 2 })

    worker.reply({ taskType, status: 'success', result: 'decoded' })
    await expect(second.promise).resolves.toBe('decoded')
    expect(webWorkerManager.webWorkers[0].status).toBe('ready')
  })
})
