const DEFAULT_GAME_BACKEND_URL = "http://127.0.0.1:5000";

function getGameBackendUrl(environment = process.env) {
  return (
    environment.GAME_BACKEND_URL
    || environment.REACT_APP_API_URL
    || DEFAULT_GAME_BACKEND_URL
  ).trim();
}

function isDemoMode(environment = process.env) {
  return (
    environment.DEMO_PREDICTABLE_MODE === 'true'
    && environment.NODE_ENV !== 'production'
  );
}

module.exports = { getGameBackendUrl, isDemoMode };
