// Prints the terms the nightly crawl covers: the current term and the next one, e.g. `115-1 115-2`.
import { currentTerm, nextTerm } from './cli.js';

const term = currentTerm();
console.log(`${term} ${nextTerm(term)}`);
