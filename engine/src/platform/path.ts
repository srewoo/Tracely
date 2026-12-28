import path from 'path-browserify';

/** POSIX paths everywhere: repositories and Tracely's own data use `/` in the browser and in Node. */
export const { basename, dirname, extname, isAbsolute, join, normalize } = path;
