/**
 * Character inventories for the generator.
 *
 * Two rules govern every set in this file.
 *
 * 1. Every entry is NFC-stable and a single code point under NFC. A password
 *    that changes shape when normalised is a password that stops working the
 *    first time an operating system, a browser, or a careless backend decides
 *    to tidy it up.
 * 2. No combining marks, no whitespace, no controls, no zero-width or bidi
 *    formatting characters. They are invisible, and an invisible character in
 *    a password is a secret kept from its owner as much as from an attacker.
 */

export type CharClassId =
  | 'lower'
  | 'upper'
  | 'digits'
  | 'symbols'
  | 'latinExtended'
  | 'greek'
  | 'cyrillic'
  | 'mathAlpha'
  | 'technical';

export type CharClass = {
  id: CharClassId;
  label: string;
  /** Short note on the practical cost of enabling this class. */
  note: string;
  /** True if every member is ASCII and universally accepted by login forms. */
  ascii: boolean;
  chars: readonly string[];
};

/** Split into code points, not UTF-16 code units. Astral planes depend on it. */
const cp = (s: string): readonly string[] => Array.from(s);

const CLASS_LIST: readonly CharClass[] = [
  {
    id: 'lower',
    label: 'Lowercase a-z',
    note: 'Accepted everywhere.',
    ascii: true,
    chars: cp('abcdefghijklmnopqrstuvwxyz'),
  },
  {
    id: 'upper',
    label: 'Uppercase A-Z',
    note: 'Accepted everywhere.',
    ascii: true,
    chars: cp('ABCDEFGHIJKLMNOPQRSTUVWXYZ'),
  },
  {
    id: 'digits',
    label: 'Digits 0-9',
    note: 'Accepted everywhere.',
    ascii: true,
    chars: cp('0123456789'),
  },
  {
    id: 'symbols',
    label: 'ASCII symbols',
    note: 'Widely accepted; a few forms reject quotes and backslashes.',
    ascii: true,
    chars: cp('!#$%&()*+,-./:;<=>?@[]^_{|}~'),
  },
  {
    id: 'latinExtended',
    label: 'Latin Extended',
    note: 'Typable on most European keyboards. Some forms strip accents.',
    ascii: false,
    chars: cp(
      'ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïðñòóôõöøùúûüýþÿĀāĂăĄąĆćČčĎďĐđĒēĖėĘęĚěĞğĢģĪīĮįİıĶķĹĺĻļĽľŁłŃńŅņŇňŌōŐőŒœŔŕŖŗŘřŚśŞşŠšŢţŤťŪūŮůŰűŲųŴŵŶŷŸŹźŻżŽž',
    ),
  },
  {
    id: 'greek',
    label: 'Greek',
    note: 'High entropy per character. Requires the on-screen keyboard to type.',
    ascii: false,
    chars: cp('ΓΔΘΛΞΠΣΦΨΩαβγδεζηθικλμνξπρστυφχψω'),
  },
  {
    id: 'cyrillic',
    label: 'Cyrillic',
    note: 'High entropy per character. Several letters mimic Latin ones.',
    ascii: false,
    chars: cp('БГДЖЗИЙЛПФЦЧШЩЪЫЬЭЮЯбвгджзийклмнптфцчшщъыьэюя'),
  },
  {
    id: 'mathAlpha',
    label: 'Mathematical alphanumerics',
    note: 'Outside the BMP. Breaks naive software that counts UTF-16 units.',
    ascii: false,
    chars: cp(
      '𝔄𝔅𝔇𝔈𝔉𝔊𝔍𝔎𝔏𝔐𝔑𝔒𝔓𝔔𝔖𝔗𝔘𝔙𝔚𝔛𝔜𝔞𝔟𝔠𝔡𝔢𝔣𝔤𝔥𝔦𝔧𝔨𝔩𝔪𝔫𝔬𝔭𝔮𝔯𝔰𝔱𝔲𝔳𝔴𝔵𝔶𝔷𝕒𝕓𝕔𝕕𝕖𝕗𝕘𝕙𝕛𝕜𝕝𝕞𝕟𝕠𝕡𝕢𝕣𝕤𝕥𝕦𝕧𝕨𝕩𝕪𝕫',
    ),
  },
  {
    id: 'technical',
    label: 'Technical symbols',
    note: 'Distinctive and rarely accepted by password fields.',
    ascii: false,
    chars: cp('¡¢£¤¥¦§©«¬®°±¶·»¿×÷‡†‰※‽⁂⁇№℧⅋∂∆∇∑∏∫≈≠≤≥⊕⊗⊙⌘⌬⍺⎔☇☍♁♆⚯'),
  },
];

export const CHAR_CLASSES: ReadonlyMap<CharClassId, CharClass> = new Map(
  CLASS_LIST.map((c) => [c.id, c]),
);

export const CHAR_CLASS_ORDER: readonly CharClassId[] = CLASS_LIST.map((c) => c.id);

/**
 * ASCII characters that collide with each other in common UI fonts. Excluded
 * wholesale rather than by representative, because none of them is clearly the
 * one a person would read correctly.
 */
export const AMBIGUOUS_ASCII: readonly string[] = cp('0O1lI|');

/**
 * Cross-script homoglyphs. The first member of each group is the one kept when
 * confusables are excluded; the rest are discarded.
 *
 * This is the quiet hazard of a Unicode password. The entropy is real, and so
 * is the morning you cannot tell your own Cyrillic 'е' from the Latin one.
 */
export const HOMOGLYPH_GROUPS: readonly (readonly string[])[] = [
  cp('aа'),
  cp('AАΑ'),
  cp('BВΒ'),
  cp('cсϲ'),
  cp('eеєΕ'),
  cp('EЕΕ'),
  cp('HНΗ'),
  cp('iіıΙ'),
  cp('jј'),
  cp('KКΚ'),
  cp('MМ'),
  cp('NΝ'),
  cp('oоοΟ'),
  cp('OОΟ'),
  cp('pрρΡ'),
  cp('PРΡ'),
  cp('sѕ'),
  cp('TТΤ'),
  cp('uυ'),
  cp('vν'),
  cp('XХΧ'),
  cp('xхχ'),
  cp('yуγ'),
  cp('YУΥ'),
  cp('ZΖ'),
  cp('ßβ'),
  cp('nη'),
  cp('wԝ'),
  cp('qԛ'),
  cp("'ʹ՛"),
  cp('-‐–—'),
  cp('.·'),
];

/** Every character dropped when `excludeConfusables` is on. */
export const CONFUSABLE_EXCLUSIONS: ReadonlySet<string> = (() => {
  const out = new Set<string>(AMBIGUOUS_ASCII);
  for (const group of HOMOGLYPH_GROUPS) {
    for (const ch of group.slice(1)) out.add(ch);
  }
  return out;
})();

/** The group a character belongs to, for the UI's "looks like" hint. */
export function homoglyphsOf(ch: string): readonly string[] {
  for (const group of HOMOGLYPH_GROUPS) {
    if (group.includes(ch)) return group.filter((c) => c !== ch);
  }
  return [];
}

const ZERO_WIDTH_AND_FORMAT = new Set(
  cp('­؜᠎​‌‍‎‏  ‪‫‬‭‮⁠⁡⁢⁣⁤⁦⁧⁨⁩⁪⁫⁬⁭⁮⁯﻿￹￺￻'),
);

/**
 * Guard enforcing the two rules at the top of this file. Applied to every
 * candidate before it can enter a pool, so a careless edit to a set above
 * cannot produce passwords that silently mutate.
 */
export function isSafeCodePoint(ch: string): boolean {
  if (Array.from(ch).length !== 1) return false;
  if (ch.normalize('NFC') !== ch) return false;
  if (ZERO_WIDTH_AND_FORMAT.has(ch)) return false;
  if (/\s/u.test(ch)) return false;
  if (/\p{C}/u.test(ch)) return false;
  if (/\p{M}/u.test(ch)) return false;
  return true;
}
