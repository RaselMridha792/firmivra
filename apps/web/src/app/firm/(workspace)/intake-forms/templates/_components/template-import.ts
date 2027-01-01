import type { FormSection, QuestionType } from '@firmivra/types';
import { parseCsv } from '../../../payroll/_components/roster-csv';

/**
 * Intake Forms Review 3 (R2-24c "Import Template"): reads a template from a CSV file, one
 * question per row. Columns: Section, Question and Type are required; Required (yes/no), Options
 * (separated by |) and Help are optional. Each row maps to a builder question; a row that cannot
 * map says why, and its type can be corrected in the preview before anything is saved. Nothing
 * here saves, publishes or sends: the dialog saves a draft template.
 */

export const SUPPORTED = 'CSV (.csv): one question per row';
export const TEMPLATE_CSV = [
  'Section,Question,Type,Required,Options,Help',
  'About you,Full name,Short answer,yes,,As it appears on your ID',
  'About you,Filing status,Dropdown,yes,Single|Married filing jointly|Head of household,',
  'Documents,Upload your W-2,File upload,no,,PDF or photo',
  'Documents,Anything else we should know?,Paragraph,no,,',
].join('\r\n');

export const TYPE_LABELS: Record<QuestionType, string> = {
  SHORT_ANSWER: 'Short answer',
  PARAGRAPH: 'Paragraph',
  MULTIPLE_CHOICE: 'Multiple choice',
  CHECKBOXES: 'Checkboxes',
  DROPDOWN: 'Dropdown',
  DATE: 'Date',
  FILE_UPLOAD: 'File upload',
  NUMBER: 'Number',
  CURRENCY: 'Currency',
  EMAIL: 'Email',
  PHONE: 'Phone',
  YES_NO: 'Yes / No',
  SIGNATURE: 'Signature',
  SECTION_BREAK: 'Section break',
  INSTRUCTION_TEXT: 'Instruction text',
};
const CHOICES: QuestionType[] = ['MULTIPLE_CHOICE', 'CHECKBOXES', 'DROPDOWN'];
const norm = (v: string) => v.toLowerCase().replace(/[^a-z]/g, '');
const ALIASES: Record<string, QuestionType> = {
  shortanswer: 'SHORT_ANSWER',
  short: 'SHORT_ANSWER',
  text: 'SHORT_ANSWER',
  paragraph: 'PARAGRAPH',
  longanswer: 'PARAGRAPH',
  long: 'PARAGRAPH',
  textarea: 'PARAGRAPH',
  multiplechoice: 'MULTIPLE_CHOICE',
  radio: 'MULTIPLE_CHOICE',
  checkboxes: 'CHECKBOXES',
  checkbox: 'CHECKBOXES',
  dropdown: 'DROPDOWN',
  select: 'DROPDOWN',
  date: 'DATE',
  fileupload: 'FILE_UPLOAD',
  file: 'FILE_UPLOAD',
  upload: 'FILE_UPLOAD',
  number: 'NUMBER',
  currency: 'CURRENCY',
  money: 'CURRENCY',
  amount: 'CURRENCY',
  email: 'EMAIL',
  phone: 'PHONE',
  telephone: 'PHONE',
  yesno: 'YES_NO',
  boolean: 'YES_NO',
  instruction: 'INSTRUCTION_TEXT',
  instructiontext: 'INSTRUCTION_TEXT',
  note: 'INSTRUCTION_TEXT',
};
export const typeOf = (v: string): QuestionType | null => ALIASES[norm(v)] ?? null;

export interface ImportRow {
  line: number;
  section: string;
  label: string;
  rawType: string;
  type: QuestionType | null;
  required: boolean;
  options: string[];
  help: string;
}

/** Why a row can't be saved yet, or null. */
export function rowProblem(r: ImportRow): string | null {
  if (!r.section) return 'Add the section name.';
  if (!r.label) return 'Add the question.';
  if (r.label.length > 300) return 'The question is longer than 300 characters.';
  if (!r.type) return `"${r.rawType || '(blank)'}" is not a question type: choose one.`;
  if (CHOICES.includes(r.type) && r.options.length === 0)
    return 'Add the choices in Options, separated by |.';
  if (r.options.length > 100 || r.options.some((o) => o.length > 200))
    return 'Up to 100 choices of up to 200 characters each.';
  if (r.help.length > 500) return 'The help text is longer than 500 characters.';
  return null;
}

const COLUMNS: Record<string, keyof ImportRow> = {
  section: 'section',
  sectionname: 'section',
  question: 'label',
  label: 'label',
  questiontext: 'label',
  type: 'rawType',
  questiontype: 'rawType',
  required: 'required',
  options: 'options',
  choices: 'options',
  help: 'help',
  helptext: 'help',
};

/** The file's rows, or why the file can't be read. */
export function readTemplateCsv(text: string): { rows: ImportRow[]; error?: string } {
  const table = parseCsv(text);
  if (table.length < 2)
    return { rows: [], error: 'The file has no question rows under its header.' };
  const header = table[0]!.map((h) => COLUMNS[norm(h)]);
  if (!['section', 'label', 'rawType'].every((c) => header.includes(c as keyof ImportRow))) {
    return {
      rows: [],
      error: 'The first row must name the columns, with at least Section, Question and Type.',
    };
  }
  if (table.length - 1 > 500) return { rows: [], error: 'Import up to 500 questions at a time.' };
  const rows = table.slice(1).map((cells, i): ImportRow => {
    const get = (field: keyof ImportRow) => {
      const c = header.indexOf(field);
      return c >= 0 ? (cells[c] ?? '').trim() : '';
    };
    const rawType = get('rawType');
    return {
      line: i + 2,
      section: get('section').slice(0, 120),
      label: get('label'),
      rawType,
      type: typeOf(rawType),
      required: ['yes', 'y', 'true', '1', 'required'].includes(get('required').toLowerCase()),
      options: get('options')
        .split('|')
        .map((o) => o.trim())
        .filter(Boolean),
      help: get('help'),
    };
  });
  return { rows };
}

/** The builder sections the ready rows make, in file order (≤ 30 sections, ≤ 100 questions each). */
export function toSections(rows: ImportRow[]): { sections: FormSection[]; error?: string } {
  const sections: FormSection[] = [];
  const byName = new Map<string, FormSection>();
  let q = 0;
  for (const r of rows) {
    if (rowProblem(r)) continue;
    let s = byName.get(r.section);
    if (!s) {
      s = {
        key: `section${sections.length + 1}`,
        title: r.section,
        description: null,
        questions: [],
      };
      byName.set(r.section, s);
      sections.push(s);
    }
    q += 1;
    s.questions.push({
      key: `q${q}`,
      type: r.type!,
      label: r.label,
      help: r.help || null,
      required: r.type === 'INSTRUCTION_TEXT' ? false : r.required,
      ...(CHOICES.includes(r.type!) ? { options: r.options } : {}),
    });
  }
  if (sections.length > 30) return { sections: [], error: 'A template has up to 30 sections.' };
  if (sections.some((s) => s.questions.length > 100))
    return { sections: [], error: 'A section has up to 100 questions.' };
  return { sections };
}
