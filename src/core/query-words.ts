import { foldText } from "./equivalents.js";
import { parseNameSize } from "./name-size.js";

/**
 * Palabras de la búsqueda para el plan de la lista. No es un dato del sitio
 * y no filtra `price` ni los grupos por EAN.
 */
export function queryContentTokens(query: string): string[] {
  return foldText(query)
    .split(" ")
    .filter((token) => /[a-z]/.test(token) && token.length >= 3);
}

/** "huevos"/"huevo" y "crema"/"cremoso". No es un diccionario: saca una s final y luego -oso/-osa/-ado/-ada o una vocal. */
export function stem(token: string): string {
  let word = token;
  if (word.length >= 5 && /[aeiou]s$/.test(word) && !word.endsWith("ss")) word = word.slice(0, -1);
  if (word.length >= 6 && /(?:oso|osa|ado|ada)$/.test(word)) return word.slice(0, -3);
  if (word.length >= 5 && /[aeiou]$/.test(word)) return word.slice(0, -1);
  return word;
}

const SAME_STEM: string[][] = [
  ["talc", "polv"],
  ["shamp", "champ"],
  ["pies", "pedic"],
];

const OPTIONAL_STEM = new Set(["bebe", "concentr", "para"]);

const BLOCKS: Array<{ query: RegExp; name: RegExp }> = [
  { query: /\bhuev/, name: /\b(chocolate|kinder|pascua|ferrero|sorpresa|bombon|confite|rocher)\b/ },
  { query: /\b(bebe|bebes|infantil|baby)\b/, name: /\b(desinfectante|ayudin|lavandina|limpiador|cocina)\b/ },
  { query: /\b(shampoo|champu)\b/, name: /\b(acondicionador|balsamo)\b/ },
];

const SYNONYM_WORD: Record<string, string> = {
  talco: "polvo",
  polvo: "talco",
  pies: "pedico",
  pedico: "pies",
};

const LOOSE_UNIT = /\b(\d+(?:[.,]\d+)?)\s+(g|gr|grs|kg|ml|l|lt|lts)\b/g;

export interface FallbackProduct {
  name: string;
  available?: boolean;
  sizeFromName?: { amount: number; unit: string } | null;
  id?: string;
  skuId?: string;
}

function sameStem(left: string, right: string): boolean {
  if (left === right) return true;
  return SAME_STEM.some((group) => group.includes(left) && group.includes(right));
}

function tokenHits(need: string, have: Set<string>): boolean {
  if (have.has(need)) return true;
  const rooted = stem(need);
  if (rooted.length < 4) return false;
  for (const token of have) {
    if (sameStem(rooted, stem(token))) return true;
  }
  return false;
}

function contentTokens(query: string, relaxed: boolean): string[] {
  const tokens = queryContentTokens(query);
  if (!relaxed) return tokens;
  return tokens.filter((token) => !OPTIONAL_STEM.has(stem(token)));
}

/** true si el nombre trae otra categoría que comparte una palabra con la búsqueda (huevo de chocolate, toallita de limpieza, acondicionador). */
export function nameConflicts(query: string, name: string): boolean {
  const foldedQuery = foldText(query);
  const foldedName = foldText(name);
  for (const block of BLOCKS) {
    if (!block.query.test(foldedQuery) || !block.name.test(foldedName)) continue;
    if (block.name.test(foldedQuery)) continue;
    if (block.query.source.includes("shampoo") && /\b(shampoo|champu)\b/.test(foldedName)) continue;
    return true;
  }
  return false;
}

export function passesQueryTokens(query: string, name: string, relaxed = false): boolean {
  const need = contentTokens(query, relaxed);
  if (!need.length) return false;
  const have = new Set(foldText(name).split(" ").filter(Boolean));
  return need.every((token) => tokenHits(token, have));
}

export function resultHitsQuery(query: string, products: Array<{ name: string }>): boolean {
  return products.some((product) => passesQueryTokens(query, product.name) && !nameConflicts(query, product.name));
}

function usable(product: FallbackProduct): boolean {
  return product.available !== false;
}

function availableHit(query: string, products: FallbackProduct[]): boolean {
  return products.some(
    (product) => usable(product) && passesQueryTokens(query, product.name) && !nameConflicts(query, product.name),
  );
}

function sameAmount(left: number, right: number): boolean {
  const scale = Math.max(Math.abs(left), Math.abs(right), 1e-9);
  return Math.abs(left - right) / scale <= 0.02;
}

/** true si la búsqueda pide un tamaño y ningún producto disponible lo trae en el nombre. */
export function sizeMissing(query: string, products: FallbackProduct[]): boolean {
  const wanted = parseNameSize(query);
  if (!wanted) return false;
  return !products.some((product) => {
    if (!usable(product) || !product.sizeFromName) return false;
    return product.sizeFromName.unit === wanted.unit && sameAmount(wanted.amount, product.sizeFromName.amount);
  });
}

function singularOf(token: string): string | null {
  if (token.length < 5 || !/[aeiou]s$/.test(token) || token.endsWith("ss")) return null;
  return token.slice(0, -1);
}

function pluralOf(token: string): string | null {
  if (token.endsWith("s") || token.length < 4 || !/[aeiou]$/.test(token)) return null;
  return `${token}s`;
}

function replaceWord(query: string, from: string, to: string): string {
  return foldText(query).replace(new RegExp(`\\b${from}\\b`, "g"), to);
}

function pushUnique(found: string[], folded: string, value: string): void {
  const next = foldText(value);
  if (!next || next === folded || found.includes(next)) return;
  found.push(next);
}

/**
 * El sitio a veces no encuentra el envase si la unidad va suelta ("250 g", "1 L").
 * Reescribe a la grafía que el nombre suele usar, o deja solo el número.
 */
export function unitQueries(query: string): string[] {
  const folded = foldText(query);
  const found: string[] = [];
  const add = (value: string) => pushUnique(found, folded, value);
  add(folded.replace(/\b(\d+(?:[.,]\d+)?)\s+g\b/g, "$1 grs"));
  add(folded.replace(/\b(\d+(?:[.,]\d+)?)\s+l\b/g, "$1 lt"));
  add(folded.replace(/\b(\d+(?:[.,]\d+)?)l\b/g, "$1 lt"));
  add(folded.replace(/\b(\d+(?:[.,]\d+)?)\s+l\b/g, "litro"));
  add(folded.replace(LOOSE_UNIT, "$1"));
  return found;
}

/** Unidad, sinónimo, pies/pedico, o singular y plural. Como mucho seis, y ninguna es la búsqueda original. */
export function alternateQueries(query: string): string[] {
  const folded = foldText(query);
  const tokens = queryContentTokens(query);
  const found: string[] = [];
  const add = (value: string) => pushUnique(found, folded, value);
  for (const next of unitQueries(query)) add(next);
  for (const token of tokens) {
    const alt = SYNONYM_WORD[token];
    if (alt) add(replaceWord(folded, token, alt));
  }
  if (/\b(talco|polvo)\b/.test(folded) && /\b(para|pies)\b/.test(folded)) {
    add(folded.replace(/\bpara\b/g, " ").replace(/\bpies\b/g, " "));
  }
  for (const token of tokens) {
    const singular = singularOf(token);
    if (singular) add(replaceWord(folded, token, singular));
  }
  for (const token of tokens) {
    const plural = pluralOf(token);
    if (plural) add(replaceWord(folded, token, plural));
  }
  return found.slice(0, 6);
}

function productKey(product: FallbackProduct): string {
  return product.skuId || product.id || product.name;
}

function mergeProducts<T extends FallbackProduct>(base: T[], extra: T[]): T[] {
  const seen = new Set(base.map(productKey));
  const merged = [...base];
  for (const product of extra) {
    const key = productKey(product);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(product);
  }
  return merged;
}

function withNote<T extends { note?: string; searchNote?: string }>(result: T, searchNote: string): T {
  return {
    ...result,
    searchNote,
    note: [result.note, searchNote].filter(Boolean).join(" "),
  };
}

export async function withQueryWordFallback<
  T extends { query: string; products: FallbackProduct[]; note?: string; searchNote?: string },
>(query: string, current: T, again: (nextQuery: string) => Promise<T>): Promise<T> {
  const wordHit = availableHit(query, current.products);
  const missingSize = sizeMissing(query, current.products);
  if (wordHit && !missingSize) return current;

  if (wordHit && missingSize) {
    for (const nextQuery of unitQueries(query)) {
      let retry: T;
      try {
        retry = await again(nextQuery);
      } catch {
        continue;
      }
      if (sizeMissing(query, retry.products)) continue;
      const searchNote = `La búsqueda «${query}» no trajo el tamaño pedido. Se suman resultados de «${nextQuery}».`;
      return withNote({ ...current, products: mergeProducts(current.products, retry.products), query }, searchNote);
    }
    return current;
  }

  for (const nextQuery of alternateQueries(query)) {
    let retry: T;
    try {
      retry = await again(nextQuery);
    } catch {
      continue;
    }
    if (!availableHit(query, retry.products) && !availableHit(nextQuery, retry.products)) continue;
    const reason = resultHitsQuery(query, current.products)
      ? "no trajo un nombre disponible con esas palabras"
      : "no trajo un nombre con esas palabras";
    const searchNote = `La búsqueda «${query}» ${reason}. Se publican resultados de «${nextQuery}».`;
    return withNote({ ...retry, query }, searchNote);
  }
  return current;
}
