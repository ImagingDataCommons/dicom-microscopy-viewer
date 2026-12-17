const path = require('node:path')
const webpack = require('webpack')
const rootPath = process.cwd()
const context = path.join(rootPath, 'src')

module.exports = {
  mode: 'production',
  context,
  entry: {
    dicomMicroscopyViewer: './dicom-microscopy-viewer.js',
    'dataLoader.worker': './webWorker/dataLoader.worker.js',
  },
  target: 'web',
  experiments: {
    outputModule: true,
  },
  output: {
    library: {
      type: 'module',
    },
    path: path.join(rootPath, 'dist', 'esm'),
    filename: '[name].min.js',
    publicPath: '',
  },
  devtool: 'source-map',
  resolve: {
    fallback: {
      fs: false,
      path: false,
    },
  },
  module: {
    /** Leave new Worker(new URL(..., import.meta.url)) to the app's bundler */
    parser: {
      javascript: {
        importMeta: false,
        url: false,
        worker: false,
      },
    },
    rules: [
      {
        test: /\.css$/,
        use: 'css-loader',
      },
      {
        test: /\.wasm$/,
        type: 'javascript/auto',
        loader: path.join(__dirname, 'wasmUrlLoader.js'),
      },
      {
        test: /codec-libjxl[\\/].*\.js$/,
        loader: path.join(__dirname, 'importMetaUrlLoader.js'),
      },
    ],
  },
  plugins: [
    /** Resolve node:fs as fs, which the fallback drops */
    new webpack.NormalModuleReplacementPlugin(/^node:/, (resource) => {
      resource.request = resource.request.replace(/^node:/, '')
    }),
  ],
}
