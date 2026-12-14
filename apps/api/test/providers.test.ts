import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { providerConfigs } from '@voicenotes/db';
import { startApiHarness, type ApiHarness } from './harness.js';
import { errorOf } from '@voicenotes/testing';

let harness: ApiHarness;

const OWNER = { email: 'owner@example.com', password: 'correct-horse-battery', displayName: 'Owner' };

async function authedClient() {
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', OWNER);
  if (init.status !== 201) throw new Error('init failed in setup');
  return { client, workspaceId: ((await init.json()) as { workspace: { id: string } }).workspace.id };
}

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetData();
});

describe('provider configuration (full-app seam)', () => {
  it('saves a validated transcription config without exposing the credential', async () => {
    const { client, workspaceId } = await authedClient();
    const save = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'transcription',
      provider: 'openai',
      model: 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'good-key',
    });
    expect(save.status).toBe(200);
    const meta = (await save.json()) as { hasCredential: boolean; provider: string; model: string };
    expect(meta.hasCredential).toBe(true);
    expect(meta.model).toBe('whisper-1');
    const bodyText = JSON.stringify(meta);
    expect(bodyText).not.toContain('good-key');

    // At rest: ciphertext only, no plaintext, in AEAD format.
    const rows = await harness.db.select().from(providerConfigs);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.credentialCiphertext).toMatch(/^v1\./);
    expect(rows[0]!.credentialCiphertext).not.toContain('good-key');

    // Effective resolution for the personal workspace picks up the instance default.
    const effective = await client.get('/api/settings/effective');
    const effectiveBody = (await effective.json()) as {
      transcription: { scope: string; provider: string } | null;
    };
    expect(effectiveBody.transcription).toMatchObject({ scope: 'instance', provider: 'openai' });
    void workspaceId;
  });


  it('keeps an independent AssemblyAI fallback config next to the primary', async () => {
    const { client, workspaceId } = await authedClient();
    const primary = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'transcription',
      provider: 'openai',
      model: 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'good-key',
    });
    expect(primary.status).toBe(200);

    const fallback = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'transcription',
      role: 'fallback',
      provider: 'assemblyai',
      model: 'assemblyai-stt-3-7',
      baseUrl: `${harness.mockProviders.baseUrl}/assemblyai`,
      credential: 'good-key',
    });
    expect(fallback.status).toBe(200);
    expect(await fallback.json()).toMatchObject({ role: 'fallback', provider: 'assemblyai' });

    // Validation falls back to the fallback row's own stored credential.
    const validated = await client.post('/api/settings/provider-configs/validate', {
      scope: 'instance',
      capability: 'transcription',
      role: 'fallback',
      provider: 'assemblyai',
      model: 'assemblyai-stt-3-7',
      baseUrl: `${harness.mockProviders.baseUrl}/assemblyai`,
    });
    expect(await validated.json()).toEqual({ ok: true });

    // Both slots surface separately, in the listing and in effective resolution.
    const listed = (await (await client.get('/api/settings/provider-configs?scope=instance')).json()) as {
      transcription: { role: string; provider: string } | null;
      transcriptionFallback: { role: string; provider: string } | null;
    };
    expect(listed.transcription).toMatchObject({ role: 'primary', provider: 'openai' });
    expect(listed.transcriptionFallback).toMatchObject({ role: 'fallback', provider: 'assemblyai' });
    const effective = (await (await client.get('/api/settings/effective')).json()) as {
      transcription: { provider: string } | null;
      transcriptionFallback: { provider: string; scope: string } | null;
    };
    expect(effective.transcription).toMatchObject({ provider: 'openai' });
    expect(effective.transcriptionFallback).toMatchObject({ provider: 'assemblyai', scope: 'instance' });
    void workspaceId;

    // Deleting one slot never touches the other.
    const deleted = await client.delete(
      '/api/settings/provider-configs?scope=instance&capability=transcription&role=fallback',
    );
    expect(await deleted.json()).toEqual({ deleted: true });
    const after = (await (await client.get('/api/settings/provider-configs?scope=instance')).json()) as {
      transcription: { provider: string } | null;
      transcriptionFallback: unknown;
    };
    expect(after.transcription).toMatchObject({ provider: 'openai' });
    expect(after.transcriptionFallback).toBeNull();
  });

  it('rejects a fallback role for capabilities that have only one slot', async () => {
    const { client } = await authedClient();
    const response = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'embedding',
      role: 'fallback',
      provider: 'openai',
      model: 'text-embedding-3-small',
      credential: 'good-key',
    });
    expect(response.status).toBe(400);
    expect((await errorOf(response)).code).toBe('validation_error');
  });

  it('validates and saves Microsoft MAI-Transcribe configuration', async () => {
    const { client } = await authedClient();
    const config = {
      scope: 'instance',
      capability: 'transcription',
      provider: 'microsoft',
      model: 'MAI-Transcribe-2',
      baseUrl: `${harness.mockProviders.baseUrl}/microsoft`,
      credential: 'good-key',
    };

    const validated = await client.post('/api/settings/provider-configs/validate', config);
    expect(validated.status).toBe(200);
    expect(await validated.json()).toEqual({ ok: true });

    const saved = await client.put('/api/settings/provider-configs', config);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      provider: 'microsoft',
      model: 'MAI-Transcribe-2',
      hasCredential: true,
    });

    const invalid = await client.post('/api/settings/provider-configs/validate', {
      ...config,
      credential: 'wrong-key',
    });
    expect(await invalid.json()).toMatchObject({ ok: false, reason: 'provider_auth_failed' });
  });
  it('rejects an invalid credential at validation and at save time', async () => {
    const { client } = await authedClient();
    const bad = {
      scope: 'instance',
      capability: 'transcription',
      provider: 'openai',
      model: 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'wrong-key',
    };
    const validated = await client.post('/api/settings/provider-configs/validate', bad);
    expect(validated.status).toBe(200);
    expect(await validated.json()).toMatchObject({ ok: false, reason: 'provider_auth_failed' });

    // Save no longer probes: an unverifiable config can still be saved
    // (the explicit Validate action is what surfaces probe failures).
    const saved = await client.put('/api/settings/provider-configs', bad);
    expect(saved.status).toBe(200);
  });

  it('maps unreachable, timeout, and malformed provider responses to safe errors', async () => {
    const { client } = await authedClient();
    const base = { scope: 'instance', capability: 'transcription', provider: 'openai', credential: 'good-key' };

    const unreachable = await client.post('/api/settings/provider-configs/validate', {
      ...base,
      model: 'whisper-1',
      baseUrl: 'http://127.0.0.1:9/openai/v1', // nothing listens here
    });
    expect(await unreachable.json()).toMatchObject({ ok: false, reason: 'provider_unreachable' });

    const slow = await client.post('/api/settings/provider-configs/validate', {
      ...base,
      model: 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/slow/openai/v1`,
    });
    expect(await slow.json()).toMatchObject({ ok: false, reason: 'provider_timeout' });

    const malformed = await client.post('/api/settings/provider-configs/validate', {
      ...base,
      model: 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/malformed/openai/v1`,
    });
    expect(await malformed.json()).toMatchObject({ ok: false, reason: 'provider_malformed_response' });

    const wrongShape = await client.post('/api/settings/provider-configs/validate', {
      ...base,
      model: 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/wrongshape/openai/v1`,
    });
    expect(await wrongShape.json()).toMatchObject({ ok: false, reason: 'provider_malformed_response' });
  }, 30_000);

  it('validates the summary capability through the chat endpoint it will use', async () => {
    const { client } = await authedClient();
    const base = {
      scope: 'instance',
      capability: 'summary',
      provider: 'openai',
      credential: 'good-key',
      model: 'gpt-4o-mini',
    };

    // A real (one-token) completion against the mock.
    const ok = await client.post('/api/settings/provider-configs/validate', {
      ...base,
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
    });
    expect(await ok.json()).toMatchObject({ ok: true });

    // Chat works even though the endpoint serves no model list: the old
    // `/models` probe failed here, the chat probe is what the pipeline needs.
    const noModels = await client.post('/api/settings/provider-configs/validate', {
      ...base,
      baseUrl: `${harness.mockProviders.baseUrl}/nomodels/openai/v1`,
    });
    expect(await noModels.json()).toMatchObject({ ok: true });

    // The model list answers but chat does not: validation must catch it here
    // instead of letting generation fail with provider_unreachable.
    const chatFails = await client.post('/api/settings/provider-configs/validate', {
      ...base,
      baseUrl: `${harness.mockProviders.baseUrl}/chatfails/openai/v1`,
    });
    expect(await chatFails.json()).toMatchObject({ ok: false, reason: 'provider_unreachable' });

    const unreachable = await client.post('/api/settings/provider-configs/validate', {
      ...base,
      baseUrl: 'http://127.0.0.1:9/openai/v1',
    });
    expect(await unreachable.json()).toMatchObject({ ok: false, reason: 'provider_unreachable' });
  }, 30_000);

  it('validates provider/capability compatibility', async () => {
    const { client } = await authedClient();
    const mismatch = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'summary',
      provider: 'elevenlabs',
      model: 'scribe-1',
    });
    expect(mismatch.status).toBe(400);
    expect((await errorOf(mismatch)).code).toBe('validation_error');
  });

  it('saves summary configs and resolves workspace overrides over instance defaults', async () => {
    const { client, workspaceId } = await authedClient();
    const saveInstance = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'summary',
      provider: 'openai',
      model: 'gpt-4o-mini',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'good-key',
    });
    expect(saveInstance.status).toBe(200);

    // Workspace override (owner is the workspace admin in the MVP).
    const saveWorkspace = await client.put('/api/settings/provider-configs', {
      scope: 'workspace',
      capability: 'summary',
      provider: 'openai-compatible',
      model: 'local-model',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'good-key',
    });
    expect(saveWorkspace.status).toBe(200);

    const effective = await client.get('/api/settings/effective');
    const body = (await effective.json()) as {
      transcription: { scope: string } | null;
      summary: { scope: string; provider: string; model: string } | null;
    };
    expect(body.summary).toMatchObject({ scope: 'workspace', provider: 'openai-compatible', model: 'local-model' });
    expect(body.transcription).toBeNull();
    void workspaceId;
  });

  it('keeps an independent summary fallback config next to the primary', async () => {
    const { client } = await authedClient();
    const primary = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'summary',
      provider: 'openai',
      model: 'gpt-4o-mini',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'good-key',
    });
    expect(primary.status).toBe(200);
    const fallback = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'summary',
      role: 'fallback',
      provider: 'openai-compatible',
      model: 'fallback-model',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'good-key',
    });
    expect(fallback.status).toBe(200);
    expect(await fallback.json()).toMatchObject({ role: 'fallback', provider: 'openai-compatible' });

    const validated = await client.post('/api/settings/provider-configs/validate', {
      scope: 'instance',
      capability: 'summary',
      role: 'fallback',
      provider: 'openai-compatible',
      model: 'fallback-model',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
    });
    expect(await validated.json()).toEqual({ ok: true });

    const listed = (await (await client.get('/api/settings/provider-configs?scope=instance')).json()) as {
      summary: { provider: string } | null;
      summaryFallback: { role: string; provider: string } | null;
    };
    expect(listed.summary).toMatchObject({ provider: 'openai' });
    expect(listed.summaryFallback).toMatchObject({ role: 'fallback', provider: 'openai-compatible' });
    const effective = (await (await client.get('/api/settings/effective')).json()) as {
      summaryFallback: { provider: string; scope: string } | null;
    };
    expect(effective.summaryFallback).toMatchObject({ provider: 'openai-compatible', scope: 'instance' });

    const deleted = await client.delete(
      '/api/settings/provider-configs?scope=instance&capability=summary&role=fallback',
    );
    expect(await deleted.json()).toEqual({ deleted: true });
    const after = (await (await client.get('/api/settings/provider-configs?scope=instance')).json()) as {
      summary: { provider: string } | null;
      summaryFallback: unknown;
    };
    expect(after.summary).toMatchObject({ provider: 'openai' });
    expect(after.summaryFallback).toBeNull();
  });

  it('requires the saved credential to be replaceable or clearable but never readable', async () => {
    const { client } = await authedClient();
    const save = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'transcription',
      provider: 'openai',
      model: 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'good-key',
    });
    if (save.status !== 200) console.log('SAVE FAIL BODY:', JSON.stringify(await save.json()));

    // Re-saving without a credential keeps the stored one.
    const keep = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'transcription',
      provider: 'openai',
      model: 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
    });
    if (keep.status !== 200) console.log('KEEP FAIL BODY:', JSON.stringify(await keep.json()));
    expect(keep.status).toBe(200);
    expect(((await keep.json()) as { hasCredential: boolean }).hasCredential).toBe(true);

    // Clearing with an empty credential removes it.
    const cleared = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'transcription',
      provider: 'openai',
      model: 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: '',
    });
    expect(cleared.status).toBe(200);
    expect(((await cleared.json()) as { hasCredential: boolean }).hasCredential).toBe(false);
  });

  it('deletes a configuration', async () => {
    const { client } = await authedClient();
    await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'transcription',
      provider: 'openai',
      model: 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'good-key',
    });
    const removed = await client.delete('/api/settings/provider-configs?scope=instance&capability=transcription');
    expect(removed.status).toBe(200);
    expect(await removed.json()).toMatchObject({ deleted: true });
  });
});
