/* Shared API & deployment version metadata used for client-server sync headers and health endpoints. */
const { version: pkgVersion } = require('../../package.json');
const { cleanEnv } = require('./sentinel');

const API_VERSION = 'v1';

function getVersionInfo(env = process.env) {
  const commitSha = cleanEnv(env.VERCEL_GIT_COMMIT_SHA) || cleanEnv(env.RENDER_GIT_COMMIT) || '';
  const vercelDeploymentId = cleanEnv(env.VERCEL_DEPLOYMENT_ID) || '';
  const deploymentId = vercelDeploymentId || (commitSha ? commitSha.slice(0, 12) : 'local');
  return {
    version: pkgVersion || '1.0.0',
    apiVersion: API_VERSION,
    deploymentId,
    vercelDeploymentId,
    commitSha,
    environment: cleanEnv(env.VERCEL_ENV) || cleanEnv(env.NODE_ENV) || 'development',
    skewProtectionEnabled: env.VERCEL_SKEW_PROTECTION_ENABLED === '1',
  };
}

module.exports = { API_VERSION, getVersionInfo };
