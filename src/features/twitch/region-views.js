import { forRegion } from './audience-region.js';

export const projectRows = (rows, region) => rows.map(row => forRegion(row, region));
