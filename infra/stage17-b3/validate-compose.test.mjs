import assert from 'node:assert/strict';
import test from 'node:test';
import { validateComposeModel } from './validate-compose.mjs';

const envFile = '/runner/_temp/stage17-b3-1-1/compose.env';

function baseModel() {
  const hardening = {
    init: true,
    read_only: true,
    tmpfs: ['/tmp'],
    user: '1000:1000',
    cap_drop: ['ALL'],
    security_opt: ['no-new-privileges:true'],
    restart: 'no',
    env_file: [envFile],
    networks: ['isolated'],
  };
  return {
    services: {
      api: {
        ...structuredClone(hardening),
        image: 'buywise-stage17-b3-api:local',
        build: { context: '../..', dockerfile: 'infra/stage17-b3/Dockerfile.api' },
        environment: {
          NODE_ENV: 'production', API_PORT: '3001', MCP_URL: 'http://mcp:8000/mcp',
          MCP_MAX_CONCURRENT_CALLS: '1', MCP_QUEUE_TIMEOUT_MS: '1000', HOME: '/tmp', TMPDIR: '/tmp',
        },
      },
      mcp: {
        ...structuredClone(hardening),
        user: '10001:10001',
        image: 'buywise-stage17-b3-mcp:local',
        build: { context: '../..', dockerfile: 'infra/stage17-b3/Dockerfile.mcp' },
        environment: {
          MCP_TRANSPORT: 'http', MCP_HTTP_HOST: '0.0.0.0', MCP_HTTP_PORT: '8000', MCP_HTTP_PATH: '/mcp',
          PYTHONDONTWRITEBYTECODE: '1', PYTHONUNBUFFERED: '1', HOME: '/tmp',
        },
      },
      smoke: {
        ...structuredClone(hardening),
        image: 'buywise-stage17-b3-api:local',
        command: ['node', 'infra/stage17-b3/smoke.mjs'],
        environment: { MCP_URL: 'http://mcp:8000/mcp', API_URL: 'http://api:3001', HOME: '/tmp', TMPDIR: '/tmp' },
      },
    },
    networks: { isolated: { internal: true, external: false } },
  };
}

test('accepts only the expected three-service private topology', () => {
  assert.equal(validateComposeModel(baseModel(), { runnerTemp: '/runner/_temp' }), true);
});

test('rejects unsafe network, host port, mount, credential interpolation, and external URL variants', () => {
  const mutations = [
    (model) => { model.networks.isolated.internal = false; },
    (model) => { model.services.api.ports = ['3001:3001']; },
    (model) => { model.services.mcp.volumes = ['/var/run/docker.sock:/var/run/docker.sock']; },
    (model) => { model.services.smoke.networks = ['isolated', 'default']; },
    (model) => { model.services.api.environment.MCP_HTTP_AUTH_TOKEN = 'must-not-be-compose-config'; },
    (model) => { model.services.api.environment.MCP_URL = 'https://example.invalid/mcp'; },
    (model) => { model.services.smoke.env_file = ['/tmp/not-runner-temp/secret.env']; },
    (model) => { model.services.mcp.cap_add = ['NET_ADMIN']; },
    (model) => { model.services.api.build.network = 'host'; },
  ];
  for (const mutate of mutations) {
    const model = baseModel();
    mutate(model);
    assert.throws(() => validateComposeModel(model, { runnerTemp: '/runner/_temp' }));
  }
});
