/** Variables that could quietly change what gets built, or which repository git works on. */
const RISKY = /^(NEXO_|VITE_|GIT_|NODE_ENV$|NODE_OPTIONS$|NODE_PATH$|npm_config_|npm_package_)/i;

/** The current environment without those, plus `extra`. */
export const cleanEnv = (extra = {}) => ({ ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !RISKY.test(name))), ...extra });
