import { describe, expect, it } from 'vitest';
import { SherpaTranscriber } from '../../src/voice/engine.js';
import { modelPaths } from '../../src/voice/models.js';

describe('SherpaTranscriber', () => {
  it('loads parakeet-tdt-0.6b-v3 as a NeMo transducer from its own folder (issue #712)', async () => {
    const seen: unknown[] = [];
    const sherpa = {
      OfflineRecognizer: {
        createAsync: async (cfg: unknown) => {
          seen.push(cfg);
          return {};
        },
      },
    };
    const t = await SherpaTranscriber.create(modelPaths('/m', 'parakeet-tdt-0.6b-v3'), sherpa as never);
    expect(t.id).toBe('parakeet-tdt-0.6b-v3');
    const dir = '/m/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8';
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      modelConfig: {
        modelType: 'nemo_transducer',
        tokens: `${dir}/tokens.txt`,
        transducer: { encoder: `${dir}/encoder.int8.onnx`, decoder: `${dir}/decoder.int8.onnx`, joiner: `${dir}/joiner.int8.onnx` },
      },
    });
  });
});
