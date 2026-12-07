// Release gate: the live suite with strict production requirements enabled.
// A partially loaded or rules-only backend fails instead of being tolerated.
process.env.TRUSTLENS_LIVE_STRICT = '1';

export { default } from './playwright.live.config';
