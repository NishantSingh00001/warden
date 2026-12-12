'use strict';

const API_VERSION = '2023-06-01';

class ModelProviderError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ModelProviderError';
    this.status = status || null;
  }
}

function createProvider(env = process.env, fetchImpl = fetch) {
  const provider = env.WARDEN_MODEL_PROVIDER;
  if (!provider) return null;
  if (!env.WARDEN_MODEL_API_KEY || !env.WARDEN_MODEL_NAME) {
    throw new ModelProviderError('Model provider is configured without an API key or model name.');
  }
  if (provider !== 'anthropic' && provider !== 'openai-compatible') {
    throw new ModelProviderError('WARDEN_MODEL_PROVIDER must be anthropic or openai-compatible.');
  }

  return {
    name: provider,
    model: env.WARDEN_MODEL_NAME,
    async complete({ system, prompt, maxTokens = 6000 }) {
      const timeout = AbortSignal.timeout(45_000);
      let url;
      let headers;
      let body;
      const baseUrl = env.WARDEN_MODEL_BASE_URL || (provider === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com/v1');
      let endpoint;
      try { endpoint = new URL(baseUrl); } catch { throw new ModelProviderError('Model base URL is invalid.'); }
      if (endpoint.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)) {
        throw new ModelProviderError('Model provider must use HTTPS except on localhost.');
      }
      if (provider === 'anthropic') {
        url = baseUrl.replace(/\/$/, '') + '/v1/messages';
        headers = {
          'content-type': 'application/json',
          'x-api-key': env.WARDEN_MODEL_API_KEY,
          'anthropic-version': API_VERSION
        };
        body = {
          model: env.WARDEN_MODEL_NAME,
          max_tokens: maxTokens,
          system,
          messages: [{ role: 'user', content: prompt }]
        };
      } else {
        const base = baseUrl.replace(/\/$/, '');
        url = base + '/chat/completions';
        headers = {
          'content-type': 'application/json',
          authorization: 'Bearer ' + env.WARDEN_MODEL_API_KEY
        };
        body = {
          model: env.WARDEN_MODEL_NAME,
          max_tokens: maxTokens,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: prompt }
          ]
        };
      }

      let response;
      try {
        response = await fetchImpl(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: timeout
        });
      } catch {
        throw new ModelProviderError('Model provider request failed or timed out.');
      }
      if (!response.ok) throw new ModelProviderError('Model provider returned HTTP ' + response.status + '.', response.status);
      const data = await response.json();
      const text = provider === 'anthropic'
        ? (data.content || []).filter((part) => part.type === 'text').map((part) => part.text).join('\n')
        : data.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || !text.trim()) throw new ModelProviderError('Model provider returned no text.');
      return { text, model: data.model || env.WARDEN_MODEL_NAME, usage: data.usage || null };
    }
  };
}

module.exports = { createProvider, ModelProviderError };
