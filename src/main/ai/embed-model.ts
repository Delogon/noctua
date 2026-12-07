// The embedding model itself, without Electron: used in-process and by the
// embedding worker thread (embed-worker.ts).

import { cpus } from 'node:os'

export const EMBEDDING_MODEL = 'Xenova/multilingual-e5-base'
export const EMBEDDING_DIMS = 768

/** workerData flag set by WorkerEmbedder; importing embed-worker elsewhere stays inert. */
export const EMBED_WORKER_MARKER = 'noctuaEmbedWorker'

/** E5 requires "passage:"/"query:" prefixes. */
export type EmbedPrefix = 'passage' | 'query'

/**
 * Intra-op threads of the ONNX session. Left to the runtime, the embedding
 * worker takes a thread per core for as long as the index is built — on an
 * 18-vCPU Apple M5 Pro that was 9 threads and ~900 % CPU while a query waited
 * 90 ms behind a batch; the same query took 90 ms with 4 threads at ~400 %
 * CPU, and the batch itself got no faster beyond 4–6 threads (measured on a
 * synthetic MatMul graph with the installed onnxruntime-node 1.30.0 — NOT on
 * the e5 model). The cap therefore never goes below the runtime's own default
 * on small machines (half the CPUs) and at most 4; NOCTUA_EMBED_ONNX_THREADS
 * overrides it for a measurement on the real model.
 */
export function onnxIntraOpThreads(cpuCount: number = cpus().length): number {
  const override = Number(process.env.NOCTUA_EMBED_ONNX_THREADS)
  if (Number.isInteger(override) && override >= 1) return override
  return Math.max(1, Math.min(4, Math.floor(cpuCount / 2)))
}

export type Extractor = (
  texts: string[],
  options: { pooling: 'mean'; normalize: boolean }
) => Promise<{ data: Float32Array; dims: number[] }>

/** Loads the quantized model; without download permission only from the cache. */
export async function loadExtractor(cacheDir: string, allowDownload: boolean): Promise<Extractor> {
  const { env, pipeline } = await import('@huggingface/transformers')
  env.cacheDir = cacheDir
  // transformers.js forwards session_options unchanged to InferenceSession.create
  // (onnxruntime-node), which applies and validates them.
  const pipe = await pipeline('feature-extraction', EMBEDDING_MODEL, {
    dtype: 'q8',
    // Without download permission: cache only, no Hugging Face request
    local_files_only: !allowDownload,
    session_options: { intraOpNumThreads: onnxIntraOpThreads(), interOpNumThreads: 1 }
  })
  return pipe as unknown as Extractor
}

export async function runExtractor(
  extractor: Extractor,
  texts: string[],
  prefix: EmbedPrefix
): Promise<Float32Array[]> {
  const output = await extractor(
    texts.map((t) => `${prefix}: ${t}`),
    { pooling: 'mean', normalize: true }
  )
  const results: Float32Array[] = []
  for (let i = 0; i < texts.length; i++) {
    // slice copies: every vector owns its buffer (transferable to the main thread)
    results.push(output.data.slice(i * EMBEDDING_DIMS, (i + 1) * EMBEDDING_DIMS))
  }
  return results
}

/**
 * Keeps one extractor per process. A failed load (download error, missing
 * cache) is forgotten so the next call can retry, possibly with download
 * permission.
 */
export class ExtractorCache {
  private promise: Promise<Extractor> | null = null

  constructor(private readonly load: typeof loadExtractor = loadExtractor) {}

  get(cacheDir: string, allowDownload: boolean): Promise<Extractor> {
    if (!this.promise) {
      const promise = this.load(cacheDir, allowDownload)
      promise.catch(() => {
        if (this.promise === promise) this.promise = null
      })
      this.promise = promise
    }
    return this.promise
  }
}
