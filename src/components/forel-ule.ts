/**
 * The Forel-Ule water colour scale, 1 (indigo blue) to 21 (cola brown), as screen colours.
 *
 * Source: the swatches published by M.R. Wernand and H.J. van der Woerd, "Ocean colour changes in
 * the North Pacific since 1930", J. Eur. Opt. Soc. Rapid Publ. 5, 10015s (2010), as reproduced in
 * C. Mobley, "Computation of the Forel-Ule color index in HydroLight", HydroLight Technical Note 8
 * (2010), Fig. 1. The values below were sampled from that figure on 2026-12-25, one per swatch.
 * A screen can only approximate them, and the form says so.
 */
export const FOREL_ULE = [
  '#1e5bb6', '#2f6dc4', '#327cbb', '#4b80a0', '#588f96', '#6d9298', '#688d85', '#739e71', '#7ba654', '#7cad38', '#94b646',
  '#94b65f', '#a5bc76', '#aab86d', '#adb55f', '#a8a965', '#ac9f5b', '#b3a051', '#ae8943', '#a36705', '#a14d05',
] as const;
/** Words for the five bands the scale is usually read in. */
export const colourWord = (n: number) => (n <= 5 ? 'blue' : n <= 9 ? 'blue-green' : n <= 13 ? 'green' : n <= 17 ? 'green-brown' : 'brown');
