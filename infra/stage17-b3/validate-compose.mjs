import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const REQUIRED_SERVICES = Object.freeze(['api', 'mcp', 'smoke']);
const NETWORK_KEY = 'isolated';

function fail(message) {
  throw new Error(message);
}

function normalizedNetworks(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return Object.keys(value);
  return [];
}

function envFilePath(entry) {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry.path === 'string') return entry.path;
  return null;
}

export function validateComposeModel(model, { runnerTemp } = {}) {
  if (!model || typeof model !== 'object') fail('Compose model is not an object');
  const services = model.services;
  if (!services || typeof services !== 'object') fail('Compose services are missing');
  const serviceNames = Object.keys(services).sort();
  if (JSON.stringify(serviceNames) !== JSON.stringify([...REQUIRED_SERVICES].sort())) {
    fail('Compose must define exactly api, mcp, and smoke services');
  }

  const networks = model.networks;
  if (!networks || Object.keys(networks).length !== 1 || !networks[NETWORK_KEY]) {
    fail('Compose must define exactly one isolated network');
  }
  if (networks[NETWORK_KEY].internal !== true || networks[NETWORK_KEY].external === true) {
    fail('Compose network must be internal and not external');
  }

  const expectedBuilds = {
    api: { context: '../..', dockerfile: 'infra/stage17-b3/Dockerfile.api', image: 'buywise-stage17-b3-api:local' },
    mcp: { context: '../..', dockerfile: 'infra/stage17-b3/Dockerfile.mcp', image: 'buywise-stage17-b3-mcp:local' },
  };
  let sharedEnvFile = null;
  for (const [name, service] of Object.entries(services)) {
    if (normalizedNetworks(service.networks).length !== 1
        || normalizedNetworks(service.networks)[0] !== NETWORK_KEY) {
      fail(`Compose service ${name} must use only the isolated network`);
    }
    const build = expectedBuilds[name];
    if (build && (service.image !== build.image || service.build?.context !== build.context
        || service.build?.dockerfile !== build.dockerfile)) {
      fail(`Compose service ${name} must use its fixed repository-root Docker build`);
    }
    if (name === 'smoke' && (service.image !== expectedBuilds.api.image
        || JSON.stringify(service.command) !== JSON.stringify(['node', 'infra/stage17-b3/smoke.mjs']))) {
      fail('Smoke service must run the fixed API-image smoke client');
    }
    for (const key of ['ports', 'volumes', 'devices', 'extra_hosts', 'dns', 'dns_search', 'links', 'external_links', 'volumes_from', 'configs', 'secrets']) {
      if (Array.isArray(service[key]) && service[key].length > 0) fail(`Compose service ${name} has forbidden ${key}`);
      if (service[key] && !Array.isArray(service[key])) fail(`Compose service ${name} has forbidden ${key}`);
    }
    if (service.network_mode || service.privileged === true || service.pid === 'host'
        || service.ipc === 'host' || service.uts === 'host' || service.cap_add
        || service.container_name || service.runtime || service.cgroup || service.cgroup_parent) {
      fail(`Compose service ${name} has a host-level or elevated setting`);
    }
    if (service.build && (service.build.network || service.build.extra_hosts || service.build.privileged)) {
      fail(`Compose service ${name} has a host-level build setting`);
    }
    if (service.read_only !== true || service.init !== true || service.restart !== 'no') {
      fail(`Compose service ${name} is missing required runtime hardening`);
    }
    if (!Array.isArray(service.cap_drop) || !service.cap_drop.includes('ALL')) {
      fail(`Compose service ${name} must drop all Linux capabilities`);
    }
    if (!Array.isArray(service.security_opt)
        || !service.security_opt.includes('no-new-privileges:true')) {
      fail(`Compose service ${name} must disable privilege escalation`);
    }
    if (!Array.isArray(service.env_file) || service.env_file.length !== 1) {
      fail(`Compose service ${name} must receive only the ephemeral test env file`);
    }
    const file = envFilePath(service.env_file[0]);
    if (!file) fail(`Compose service ${name} env_file path is invalid`);
    if (sharedEnvFile === null) sharedEnvFile = file;
    else if (sharedEnvFile !== file) fail('All services must receive the same ephemeral test identity file');
    if (runnerTemp) {
      const absolute = path.resolve(file);
      const root = path.resolve(runnerTemp) + path.sep;
      if (!absolute.startsWith(root)) fail(`Compose service ${name} env_file is outside RUNNER_TEMP`);
    } else if (!file.includes('STAGE17_B3_ENV_FILE')) {
      fail(`Compose service ${name} env_file is not parameterized to the temporary file`);
    }
    const env = service.environment ?? {};
    if (Object.hasOwn(env, 'MCP_HTTP_AUTH_TOKEN') || Object.hasOwn(env, 'MCP_HTTP_TENANT_ID')) {
      fail(`Compose service ${name} must not interpolate credentials into Compose config`);
    }
  }

  const expectedEnvironment = {
    api: {
      NODE_ENV: 'production', API_PORT: '3001', MCP_URL: 'http://mcp:8000/mcp',
      MCP_MAX_CONCURRENT_CALLS: '1', MCP_QUEUE_TIMEOUT_MS: '1000', HOME: '/tmp', TMPDIR: '/tmp',
    },
    mcp: {
      MCP_TRANSPORT: 'http', MCP_HTTP_HOST: '0.0.0.0', MCP_HTTP_PORT: '8000', MCP_HTTP_PATH: '/mcp',
      PYTHONDONTWRITEBYTECODE: '1', PYTHONUNBUFFERED: '1', HOME: '/tmp',
    },
    smoke: { MCP_URL: 'http://mcp:8000/mcp', API_URL: 'http://api:3001', HOME: '/tmp', TMPDIR: '/tmp' },
  };
  for (const [name, expected] of Object.entries(expectedEnvironment)) {
    const actual = services[name].environment ?? {};
    if (JSON.stringify(Object.keys(actual).sort()) !== JSON.stringify(Object.keys(expected).sort())) {
      fail(`Compose service ${name} has an unexpected environment variable`);
    }
    for (const [key, value] of Object.entries(expected)) {
      if (String(actual[key]) !== value) fail(`Compose service ${name} environment differs from its fixed allowlist`);
    }
  }
  for (const name of REQUIRED_SERVICES) {
    if (!Array.isArray(services[name].tmpfs) || services[name].tmpfs.length !== 1
        || services[name].tmpfs[0] !== '/tmp') {
      fail(`Compose service ${name} must use only its disposable /tmp filesystem`);
    }
    if (services[name].user === undefined || services[name].user === '0' || services[name].user === 'root') {
      fail(`Compose service ${name} must run as an unprivileged user`);
    }
  }
  return true;
}

function docker(args) {
  const result = spawnSync('docker', args, { encoding: 'utf8', windowsHide: true });
  if (result.error || result.status !== 0) fail('Docker isolation inspection failed');
  return result.stdout.trim();
}

function parseJson(text, label) {
  try {
    return JSON.parse(text);
  } catch {
    fail(`Docker returned invalid ${label} metadata`);
  }
}

function assertNoDefaultRoutes(id) {
  const v4 = docker(['exec', id, 'cat', '/proc/net/route']);
  if (v4.split(/\r?\n/).slice(1).some((line) => {
    const fields = line.trim().split(/\s+/);
    return fields.length >= 8 && fields[1] === '00000000' && fields[7] === '00000000';
  })) fail('Runtime container has an IPv4 default route');
  const v6 = docker(['exec', id, 'cat', '/proc/net/ipv6_route']);
  if (v6.split(/\r?\n/).some((line) => {
    const fields = line.trim().split(/\s+/);
    return fields.length >= 10 && /^0{32}$/i.test(fields[0]) && fields[1] === '00';
  })) fail('Runtime container has an IPv6 default route');
}

export function validateRuntimeIsolation({ projectName, composeFile, composeEnvFile }) {
  if (!/^[a-z0-9][a-z0-9-]{2,80}$/.test(projectName)) fail('Invalid unique Compose project name');
  const expectedNetwork = `${projectName}_isolated`;
  const internal = docker(['network', 'inspect', '--format', '{{.Internal}}', expectedNetwork]);
  if (internal !== 'true') fail('Runtime network is not marked internal');

  const ids = docker([
    'compose', '--project-name', projectName,
    '--env-file', composeEnvFile,
    '-f', composeFile,
    'ps', '--all', '--quiet',
  ]).split(/\s+/).filter(Boolean);
  if (ids.length !== REQUIRED_SERVICES.length) fail('Unexpected number of Compose containers');

  const seen = new Set();
  for (const id of ids) {
    const service = docker(['inspect', '--format', '{{index .Config.Labels "com.docker.compose.service"}}', id]);
    const containerProject = docker(['inspect', '--format', '{{index .Config.Labels "com.docker.compose.project"}}', id]);
    if (!REQUIRED_SERVICES.includes(service) || seen.has(service) || containerProject !== projectName) {
      fail('Unexpected Compose container identity');
    }
    seen.add(service);

    const networks = parseJson(docker(['inspect', '--format', '{{json .NetworkSettings.Networks}}', id]), 'network');
    if (!networks || Object.keys(networks).length !== 1 || !Object.hasOwn(networks, expectedNetwork)) {
      fail('A service container is attached to an unexpected network');
    }
    const networkMode = docker(['inspect', '--format', '{{.HostConfig.NetworkMode}}', id]);
    if (networkMode !== expectedNetwork) fail('A service container uses host or another network mode');

    const portBindings = parseJson(docker(['inspect', '--format', '{{json .HostConfig.PortBindings}}', id]), 'port');
    if (portBindings && Object.values(portBindings).some((bindings) => Array.isArray(bindings) && bindings.length > 0)) {
      fail('A service container has a published host port');
    }
    const mounts = parseJson(docker(['inspect', '--format', '{{json .Mounts}}', id]), 'mount');
    if (!Array.isArray(mounts) || mounts.length !== 0) fail('A service container has a host mount');
    if (service !== 'smoke') assertNoDefaultRoutes(id);
  }
  if (seen.size !== REQUIRED_SERVICES.length) fail('One or more expected service containers are missing');
  return true;
}

async function main(argv) {
  if (argv[0] === '--config' && argv[1]) {
    const model = JSON.parse(await readFile(argv[1], 'utf8'));
    validateComposeModel(model, { runnerTemp: process.env.RUNNER_TEMP });
    console.log('Compose static isolation checks passed');
    return;
  }
  if (argv[0] === '--runtime' && argv.length === 4) {
    validateRuntimeIsolation({ projectName: argv[1], composeFile: argv[2], composeEnvFile: argv[3] });
    console.log('Compose runtime isolation checks passed');
    return;
  }
  console.error('Usage: validate-compose.mjs --config <json> | --runtime <project> <compose-file> <compose-env-file>');
  process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href) {
  main(process.argv.slice(2)).catch(() => {
    console.error('Compose validation failed; details are intentionally limited.');
    process.exitCode = 1;
  });
}
