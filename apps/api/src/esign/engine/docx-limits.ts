// Firm Sign Word files (FS-C04): how much XML is read, and that it is plain, well-formed XML. The
// Word reader keeps every tag as an object (about 2.3 KB each, an attribute 350 bytes, text about
// 10 bytes a character), so a file of a few kilobytes could ask for more memory than the API has.
// A 150-page agreement needs about half of it.

/** What reading the XML may take, estimated. */
export const MAX_XML_MEMORY = 350 * 1024 * 1024;

const LT = 0x3c;
const SLASH = 0x2f;
const QUOTES = [0x22, 0x27];

/** Counts the memory that XML takes once read, chunk by chunk. An attribute has two quotes. */
export function xmlMemory() {
  let bytes = 0;
  let before = 0;
  return {
    get bytes() {
      return bytes;
    },
    add(chunk: Uint8Array) {
      bytes += chunk.length * 10;
      for (const byte of chunk) {
        if (before === LT && byte !== SLASH) bytes += 2300;
        else if (QUOTES.includes(byte)) bytes += 175;
        before = byte;
      }
    },
  };
}

/** What is not a tag, and where each ends. */
const ASIDES = [
  ['<!--', '-->'],
  ['<![CDATA[', ']]>'],
  ['<?', '?>'],
] as const;

/**
 * The XML as the patterns here can read it, or null when it is not well formed: every tag closes,
 * in order, and every attribute has a value in quotes. Comments and processing instructions are
 * left out, CDATA is written as text, and a ">" in a value as "&gt;", so a "<" always starts a tag
 * and a ">" always ends one. Without this, a pattern that looks for a closing tag could read on to
 * the end of the file from each opening one, and the reader keep attributes nobody counted.
 */
export function plainXml(xml: string): string | null {
  const name = /[^\s/><="'&]+/y;
  const attribute = /\s+[^\s/><="'&]+\s*=\s*(?:"[^"<]*"|'[^'<]*')/y;
  const end = /\s*(\/?)>/y;
  const open: string[] = [];
  const out: string[] = [];
  let at = 0;
  for (let lt = xml.indexOf('<'); lt >= 0; lt = xml.indexOf('<', at)) {
    out.push(xml.slice(at, lt));
    const aside = ASIDES.find(([start]) => xml.startsWith(start, lt));
    if (aside) {
      const [start, stop] = aside;
      const stops = xml.indexOf(stop, lt + start.length);
      if (stops < 0) return null;
      if (start === '<![CDATA[')
        out.push(
          xml
            .slice(lt + start.length, stops)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;'),
        );
      at = stops + stop.length;
      continue;
    }
    const closes = xml[lt + 1] === '/';
    name.lastIndex = lt + (closes ? 2 : 1);
    const tag = name.exec(xml)?.[0];
    if (!tag) return null;
    let to = name.lastIndex;
    for (attribute.lastIndex = to; !closes && attribute.exec(xml); to = attribute.lastIndex);
    end.lastIndex = to;
    const ends = end.exec(xml);
    if (!ends) return null;
    if (closes ? open.pop() !== tag || ends[1] : false) return null;
    if (!closes && !ends[1]) open.push(tag);
    out.push(xml.slice(lt, to).replace(/>/g, '&gt;'), `${ends[1]}>`);
    at = end.lastIndex;
  }
  out.push(xml.slice(at));
  return open.length === 0 ? out.join('') : null;
}
