import autocannon from 'autocannon';

const rawTarget = process.env.LOMFINI_LOAD_TEST_URL;
if (!rawTarget) {
  throw new Error('Set LOMFINI_LOAD_TEST_URL to a local or explicitly approved staging /health URL.');
}

const target = new URL(rawTarget);
const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
const stagingApproval = process.env.LOMFINI_LOAD_TEST_ALLOW_STAGING === 'I_CONFIRM_STAGING_LOAD_TEST';
if (target.pathname !== '/health' || target.search || target.hash) {
  throw new Error('Load testing is restricted to the GET /health endpoint; query parameters are not allowed.');
}
if (!isLocal && !(stagingApproval && target.protocol === 'https:')) {
  throw new Error('Only localhost is allowed by default. For approved HTTPS staging, set LOMFINI_LOAD_TEST_ALLOW_STAGING=I_CONFIRM_STAGING_LOAD_TEST.');
}

const result = await new Promise((resolve, reject) => {
  autocannon({ url: target.href, method: 'GET', duration: 10, connections: 5, pipelining: 1, timeout: 10 }, (error, stats) => {
    if (error) reject(error);
    else resolve(stats);
  });
});

console.log(JSON.stringify({ url: target.origin + target.pathname, durationSeconds: 10, connections: 5, requestsPerSecond: result.requests.average, latencyMs: result.latency, statusCodes: result.statusCodeStats }, null, 2));
