const path = require('node:path')

/** Emits a .wasm file and exports its URL in a form the app's bundler finds */
module.exports = function wasmUrlLoader(content) {
  const name = path.basename(this.resourcePath)
  this.emitFile(name, content)
  return `module.exports = new URL(${JSON.stringify(`./${name}`)}, import.meta.url).href`
}
module.exports.raw = true
