import { z } from 'zod';
import { ServiceKind } from '../db-enums.js';

// The intake form engine (R11): one versioned definition per service form, the same for Begin
// Online (the public intake on a firm's portal site, no account) and the client's Intake Forms tab
// in the portal. A definition is plain JSON: it is stored in IntakeForm.definition per firm and
// service, a published version never changes (packages/db), and the API returns it with every
// draft and intake so a screen renders and checks the form from it.
//
// Shape: steps (the stepper), each with sections (the numbered panels), each with fields. Every
// field has a key that is unique in its form; the answers are one flat map from field key to a
// typed value (answers.ts). A step, section or field can carry `showIf`: it is shown only while an
// earlier field has the given answer (a hidden field is not checked and its answer is dropped on
// submit). The last step is the review step (`review: true`): the screen shows the answers of the
// steps before it with an Edit link per step, then the review step's own fields (payment choice,
// consent boxes). The agreement, its acknowledgments and the signature are not part of a form:
// they come from the firm's versioned agreements (R14, `api.publicAgreements(slug)`).
//
// Texts may hold `{taxYear}` and `{firmName}`: the screen fills them with `fillIntakeText()` (the
// tax year comes with the draft or intake; the firm's name from its portal branding).

/** The six services' forms: ServiceKind without OTHER. */
export const IntakeFormKey = ServiceKind.exclude(['OTHER']);
export type IntakeFormKey = z.infer<typeof IntakeFormKey>;

/** Words that are never keys: they are an object's own machinery in JavaScript. */
const RESERVED_KEYS: readonly string[] = ['constructor', 'prototype'];

/**
 * A step's, section's or field's key (and an answer's): camelCase, starting with a letter, at
 * most 64 characters, never `constructor` or `prototype` (`__proto__` is not this shape).
 */
export const IntakeKey = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]{0,63}$/, 'Not a valid key')
  .refine((key) => !RESERVED_KEYS.includes(key), 'Not a valid key');
/** An option's stored value: upper-case letters, digits and `_` (e.g. `MARRIED_FILING_JOINTLY`). */
export const IntakeOptionValue = z.string().regex(/^[A-Z0-9][A-Z0-9_]{0,63}$/, 'Not a valid code');

/** Limits every definition and answer keeps. */
export const INTAKE_LIMITS = {
  /** The longest text answer (a textarea's `maxLength` is at most this). */
  maxText: 10_000,
  /** The longest "Please explain why" for a document the person doesn't have. */
  maxReason: 1000,
  /** The largest currency answer, in cents: $999,999,999.99. */
  maxCents: 99_999_999_999,
  /** The most answers in one form. */
  maxAnswers: 500,
  /**
   * The most rows a group (dependents, assets...) can hold: 51, so a state group has one row for
   * every US_STATES code (the 50 states and DC; #74 review, Dec 17).
   */
  maxRows: 51,
  /** The most keys in one group row: its `id` and up to 30 fields. */
  maxRowKeys: 31,
  /** The most rows and columns a grid can have. */
  maxGridRows: 50,
  maxGridColumns: 10,
  /**
   * The most files one upload field can allow (its `maxFiles`, which is the limit that applies).
   * Every file counts, a blocked one too, until it is removed.
   */
  maxFilesPerSlot: 20,
  /** The most files in one draft or intake, every file counted. */
  maxFiles: 50,
  /**
   * The most fields in one form, a group's own fields counted too (the largest built-in form,
   * Bookkeeping, has 95 at the top level and 102 in all).
   */
  maxFields: 200,
  /** The longest label, title, placeholder or button text (built-in: 246 characters). */
  maxLabel: 300,
  /** The longest help, subtitle, info text or option help (built-in: 285). */
  maxHelp: 500,
  /** The longest option label, card tag, card bullet or upload example (built-in: 66). */
  maxOptionLabel: 200,
  /** The most options of one choice field (built-in: 23), as many as an answer can tick. */
  maxOptions: 100,
  /** The most bullets on a card or examples next to a drop zone (built-in: 13). */
  maxBullets: 30,
} as const;

/** A label, title, placeholder or button text. */
const Label = z.string().max(INTAKE_LIMITS.maxLabel);
/** A help line, subtitle or text to read. */
const Help = z.string().max(INTAKE_LIMITS.maxHelp);
/** An option's label, a card's tag or bullet, an upload example. */
const OptionText = z.string().max(INTAKE_LIMITS.maxOptionLabel);

/** The codes a condition lists: at least one, at most as many as a field has options. */
const ConditionCodes = z.array(IntakeOptionValue).min(1).max(INTAKE_LIMITS.maxOptions);

/** A year range, both ends included; at least one end (checked with the definition). */
const YearRange = z.object({
  from: z.number().int().min(1900).max(2100).optional(),
  to: z.number().int().min(1900).max(2100).optional(),
});

/**
 * Shown only while an earlier field (in the form, or in the same group row) has this answer:
 * `equals` a yes/no, checkbox or single choice (an option's code or a state code); `oneOf`
 * single-choice codes; `includesAny` of the codes ticked in a multiple choice; `yearIn` a year
 * field's answer within the range (Intake guide A AT-06.3: credit questions by tax year). A field
 * that is itself hidden has no answer.
 */
export const IntakeCondition = z.union([
  z.object({ field: IntakeKey, equals: z.union([IntakeOptionValue, z.boolean()]) }),
  z.object({ field: IntakeKey, oneOf: ConditionCodes }),
  z.object({ field: IntakeKey, includesAny: ConditionCodes }),
  z.object({ field: IntakeKey, yearIn: YearRange }),
]);
export type IntakeCondition = z.infer<typeof IntakeCondition>;

export const IntakeOption = z.object({
  value: IntakeOptionValue,
  label: OptionText,
  /** A line under the label: a card's description, a payment option's terms. */
  help: Help.optional(),
  /** Bullet points on a card (the bookkeeping packages). */
  details: z.array(OptionText).max(INTAKE_LIMITS.maxBullets).optional(),
  /** A tag on a card, e.g. "Most Popular". */
  badge: OptionText.optional(),
  /**
   * Intake guide A (AT-02.3, AT-03.5): this answer goes to the preparer's review list (`flaggedAnswers`):
   * the client is never blocked or told it is wrong.
   */
  flag: z.boolean().optional(),
  /**
   * Intake guide A (#74, `estimatedPaidTo`): a "select all that apply" answer that can't be ticked
   * with any other, e.g. "No payments yet". Checkboxes only.
   */
  exclusive: z.boolean().optional(),
  /**
   * Intake guide A QT-02.4: offered only while an earlier field of the form has this answer ("Yes,
   * to a state" only when a state agency was chosen on Step 1). Submit refuses a hidden option.
   * Not for a group row's fields.
   */
  showIf: IntakeCondition.optional(),
});
export type IntakeOption = z.infer<typeof IntakeOption>;

const base = {
  key: IntakeKey,
  label: Label,
  /** A hint under the label. */
  help: Help.optional(),
  placeholder: Label.optional(),
  /** Checked on submit only, and only while the field is shown. */
  required: z.boolean(),
  showIf: IntakeCondition.optional(),
};
const field = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) =>
  z.object({ ...base, type: z.literal(type), ...shape });
const Display = z.enum(['list', 'cards']).optional();

// ---------- Field types ----------
// The answer each type takes is in answers.ts (`checkIntakeAnswers`).

/** One line of text. */
export const IntakeTextField = field('text', { maxLength: z.number().int().min(1).max(1000) });
/** Several lines; the screen shows a counter ("0/1,000"). */
export const IntakeTextareaField = field('textarea', {
  maxLength: z.number().int().min(1).max(INTAKE_LIMITS.maxText),
});
export const IntakeEmailField = field('email', {});
/** Stored as E.164; a US number may be typed without +1. */
export const IntakePhoneField = field('phone', {});
/** A website; `example.com` is stored as `https://example.com`. */
export const IntakeUrlField = field('url', {});
/** YYYY-MM-DD. `past`: no date after today (a date of birth). */
export const IntakeDateField = field('date', { past: z.boolean() });
/** A month of a year, YYYY-MM ("MM/YYYY" on screen). */
export const IntakeMonthField = field('month', {});
/** A year, 1900 to 2100 (the screen offers recent years). */
export const IntakeYearField = field('year', {});
/** A whole number (counts). */
export const IntakeNumberField = field('number', {
  min: z.number().int(),
  max: z.number().int(),
});
/** An amount in whole cents ($1,234.56 is 123456). */
export const IntakeCurrencyField = field('currency', {
  min: z.number().int().min(-INTAKE_LIMITS.maxCents),
  max: z.number().int().max(INTAKE_LIMITS.maxCents),
});
/** 9 digits, masked on screen. Only the last 4 ever come back from the API. */
export const IntakeSsnField = field('ssn', {});
/** 9 digits (XX-XXXXXXX). Only the last 4 ever come back from the API. */
export const IntakeEinField = field('ein', {});
/** A US ZIP code: 5 digits, or ZIP+4. */
export const IntakeZipField = field('zip', {});
/** A US state or DC by its two-letter code (US_STATES); `multiple` for "select all that apply". */
export const IntakeStateField = field('state', { multiple: z.boolean() });
/** Yes or No (radios). */
export const IntakeYesNoField = field('yesNo', {});
/** One tick box; a required one must be ticked (a consent or a certification). */
export const IntakeCheckboxField = field('checkbox', {});
/** One choice as radios (`display: 'cards'` for the bookkeeping packages). */
export const IntakeRadioField = field('radio', {
  options: z.array(IntakeOption).min(2).max(INTAKE_LIMITS.maxOptions),
  display: Display,
  /** Chosen when the form opens (the "Most Popular" package). */
  defaultValue: IntakeOptionValue.optional(),
});
/** One choice from a dropdown. */
export const IntakeSelectField = field('select', {
  options: z.array(IntakeOption).min(1).max(INTAKE_LIMITS.maxOptions),
});
/** Any number of choices ("Select all that apply"). */
export const IntakeCheckboxesField = field('checkboxes', {
  options: z.array(IntakeOption).min(1).max(INTAKE_LIMITS.maxOptions),
  display: Display,
  /** At least this many when required (1 if left out). */
  minItems: z.number().int().min(1).optional(),
  /** A "select all" shortcut's label, e.g. "Select All or Most". */
  selectAll: Label.optional(),
});

const SCALAR_FIELDS = [
  IntakeTextField,
  IntakeTextareaField,
  IntakeEmailField,
  IntakePhoneField,
  IntakeUrlField,
  IntakeDateField,
  IntakeMonthField,
  IntakeYearField,
  IntakeNumberField,
  IntakeCurrencyField,
  IntakeSsnField,
  IntakeEinField,
  IntakeZipField,
  IntakeStateField,
  IntakeYesNoField,
  IntakeCheckboxField,
  IntakeRadioField,
  IntakeSelectField,
  IntakeCheckboxesField,
] as const;

/** A field that holds one value: the only kinds a group row can hold. */
export const IntakeScalarField = z.discriminatedUnion('type', [...SCALAR_FIELDS]);
export type IntakeScalarField = z.infer<typeof IntakeScalarField>;

/**
 * A table of amounts, dates or notes: rows by columns, e.g. income sources by Q1 to Q4 and Total
 * Annual. With `totalLabel` the screen adds a footer row that sums each currency column (shown,
 * never stored).
 */
export const IntakeGridField = field('grid', {
  rows: z
    .array(
      z.object({
        key: IntakeKey,
        label: Label,
        help: Help.optional(),
        /** The placeholder of this row's text cells ("e.g., physical products"). */
        placeholder: Label.optional(),
      }),
    )
    .min(1)
    .max(INTAKE_LIMITS.maxGridRows),
  columns: z
    .array(
      z.object({
        key: IntakeKey,
        label: Label,
        type: z.enum(['currency', 'date', 'text']),
        /** Text columns: at most this many characters (200 if left out). */
        maxLength: z.number().int().min(1).max(1000).optional(),
      }),
    )
    .min(1)
    .max(INTAKE_LIMITS.maxGridColumns),
  totalLabel: Label.optional(),
});
export type IntakeGridField = z.infer<typeof IntakeGridField>;

/**
 * Repeating rows of the same fields ("Dependent 1", "+ Add Another Dependent"). A required group
 * needs at least one row (or `minItems`); each row's own required fields are checked on submit.
 */
export const IntakeGroupField = field('group', {
  fields: z
    .array(IntakeScalarField)
    .min(1)
    .max(INTAKE_LIMITS.maxRowKeys - 1),
  minItems: z.number().int().min(0).max(INTAKE_LIMITS.maxRows),
  maxItems: z.number().int().min(1).max(INTAKE_LIMITS.maxRows),
  /** "Dependent": the screen numbers the rows ("Dependent 1"). */
  itemLabel: Label,
  /** "Add Another Dependent". */
  addLabel: Label,
  /** A question above the add button (AT-04.1: "Do you have any other dependents to report..."). */
  addPrompt: Label.optional(),
  /**
   * Fields of a row that together name one person or thing: on submit two rows with the same
   * answers to all of them are one record entered twice (AT-04.1).
   */
  uniqueBy: z.array(IntakeKey).min(1).max(5).optional(),
  /**
   * Intake guide A QT-02.4: one row per state chosen in an earlier field of the form (`field`, a
   * multiple state field), with that state in the row's `key` field (a single state field), never
   * typed again. The rows follow the earlier answer: none is added or removed by hand
   * (`intakeRowsFrom`).
   */
  rowsFrom: z.object({ field: IntakeKey, key: IntakeKey }).optional(),
});
export type IntakeGroupField = z.infer<typeof IntakeGroupField>;

/**
 * An upload slot. The files are uploaded on their own (the draft's or intake's `createUpload`
 * with this key as `slot`); the answer holds only "I don't have this document" and the reason. A
 * required slot needs a file that is not blocked, or that box ticked with a reason. On submit the
 * files of a slot the answers hide are taken out of the form (`hiddenSlotUploads`).
 */
export const IntakeUploadField = field('upload', {
  /** Offer "I don't have this document" with a "Please explain why" box. */
  notAvailable: z.boolean(),
  /**
   * Intake guide B BK-02.1: a required slot is optional while an earlier field of the form has this
   * answer ("I will provide my documents later"). See `intakeUploadRequired`.
   */
  optionalWhen: IntakeCondition.optional(),
  /** "Examples of Income Documents": shown next to the drop zone. */
  examples: z.array(OptionText).max(INTAKE_LIMITS.maxBullets).optional(),
  /**
   * The most files this slot takes (409 TOO_MANY_FILES after that): this limit applies, at most
   * INTAKE_LIMITS.maxFilesPerSlot. Every file counts, a blocked one too, until it is removed.
   */
  maxFiles: z.number().int().min(1).max(INTAKE_LIMITS.maxFilesPerSlot),
});
export type IntakeUploadField = z.infer<typeof IntakeUploadField>;

/** A link of an info text: https only, `{taxYear}` filled in as the form is shown. */
export const IntakeLink = z.object({
  label: OptionText,
  href: z
    .string()
    .max(500)
    .regex(/^https:\/\/[^\s"<>]+$/, 'Not an https link'),
  /**
   * Intake guide A AT-06.1: a link for one tax year's edition (an IRS PDF for {taxYear}), shown
   * only for a year before the current one; the IRS posts a year's edition only once it is out,
   * so the current year links to the current edition instead.
   */
  pastYearOnly: z.boolean().optional(),
});
export type IntakeLink = z.infer<typeof IntakeLink>;

/** Text to read, with no answer ("For your security, please do not enter passwords"). */
export const IntakeInfoField = z.object({
  key: IntakeKey,
  type: z.literal('info'),
  label: Label,
  text: Help,
  required: z.literal(false),
  showIf: IntakeCondition.optional(),
  /** Closed until opened, with the label as its button (AT-05.1 "Who qualifies as a dependent?"). */
  collapsed: z.boolean().optional(),
  /** Bullet points under the text. */
  points: z.array(OptionText).max(INTAKE_LIMITS.maxBullets).optional(),
  /** Links under the text, opened in a new tab: https only; `{taxYear}` is filled in (AT-06.1). */
  links: z.array(IntakeLink).max(5).optional(),
});
export type IntakeInfoField = z.infer<typeof IntakeInfoField>;

export const IntakeField = z.discriminatedUnion('type', [
  ...SCALAR_FIELDS,
  IntakeGridField,
  IntakeGroupField,
  IntakeUploadField,
  IntakeInfoField,
]);
export type IntakeField = z.infer<typeof IntakeField>;
export type IntakeFieldType = IntakeField['type'];

/** A numbered panel of a step. */
export const IntakeSection = z.object({
  key: IntakeKey,
  title: Label,
  subtitle: Help.optional(),
  showIf: IntakeCondition.optional(),
  fields: z.array(IntakeField).min(1).max(100),
});
export type IntakeSection = z.infer<typeof IntakeSection>;

/** One step of the stepper. The review step is the last one. */
export const IntakeStep = z.object({
  key: IntakeKey,
  title: Label,
  subtitle: Help.optional(),
  /** A hidden step is skipped (Annual Tax step 2 only for business returns). */
  showIf: IntakeCondition.optional(),
  review: z.boolean(),
  sections: z.array(IntakeSection).min(1).max(30),
});
export type IntakeStep = z.infer<typeof IntakeStep>;

type Ctx = z.RefinementCtx;
const problem = (ctx: Ctx, path: (string | number)[], message: string) =>
  ctx.addIssue({ code: 'custom', path, message });

/** The field kinds a condition can read, and what it can ask of them. */
function checkCondition(
  ctx: Ctx,
  path: (string | number)[],
  condition: IntakeCondition,
  earlier: ReadonlyMap<string, IntakeField>,
) {
  const target = earlier.get(condition.field);
  if (!target) {
    problem(ctx, path, `showIf reads "${condition.field}", which is not an earlier field`);
    return;
  }
  const codes =
    target.type === 'radio' || target.type === 'select' || target.type === 'checkboxes'
      ? target.options.map((o) => o.value)
      : null;
  const known = (values: readonly string[]) =>
    codes === null || values.every((v) => codes.includes(v));
  if ('equals' in condition) {
    const ok =
      typeof condition.equals === 'boolean'
        ? target.type === 'yesNo' || target.type === 'checkbox'
        : ['radio', 'select'].includes(target.type) ||
          (target.type === 'state' && !target.multiple);
    if (!ok || (typeof condition.equals === 'string' && !known([condition.equals]))) {
      problem(ctx, path, `showIf cannot compare "${condition.field}" with that value`);
    }
  } else if ('oneOf' in condition) {
    const ok =
      ['radio', 'select'].includes(target.type) || (target.type === 'state' && !target.multiple);
    if (!ok || !known(condition.oneOf)) {
      problem(ctx, path, `showIf "oneOf" needs a single choice field: "${condition.field}"`);
    }
  } else if ('yearIn' in condition) {
    const { from, to } = condition.yearIn;
    if (target.type !== 'year') {
      problem(ctx, path, `showIf "yearIn" needs a year field: "${condition.field}"`);
    } else if (from === undefined && to === undefined) {
      problem(ctx, path, 'showIf "yearIn" needs from or to');
    } else if (from !== undefined && to !== undefined && from > to) {
      problem(ctx, path, 'showIf "yearIn" starts after it ends');
    }
  } else {
    const ok = target.type === 'checkboxes' || (target.type === 'state' && target.multiple);
    if (!ok || !known(condition.includesAny)) {
      problem(
        ctx,
        path,
        `showIf "includesAny" needs a multiple choice field: "${condition.field}"`,
      );
    }
  }
}

function checkOptions(
  ctx: Ctx,
  path: (string | number)[],
  f: IntakeField,
  earlier: ReadonlyMap<string, IntakeField>,
  inRow: boolean,
) {
  if (f.type !== 'radio' && f.type !== 'select' && f.type !== 'checkboxes') return;
  const values = f.options.map((o) => o.value);
  if (new Set(values).size !== values.length) problem(ctx, path, `"${f.key}" repeats an option`);
  if (f.type === 'radio' && f.defaultValue && !values.includes(f.defaultValue)) {
    problem(ctx, path, `"${f.key}" defaults to an option it does not have`);
  }
  f.options.forEach((o, i) => {
    const optionPath = [...path, 'options', i];
    if (o.exclusive && f.type !== 'checkboxes') {
      problem(ctx, optionPath, `Only a multiple choice option can be exclusive: "${f.key}"`);
    }
    if (!o.showIf) return;
    if (inRow) problem(ctx, optionPath, `A group row's option can't have a condition: "${f.key}"`);
    else checkCondition(ctx, [...optionPath, 'showIf'], o.showIf, earlier);
  });
}

function checkField(
  ctx: Ctx,
  path: (string | number)[],
  f: IntakeField,
  earlier: ReadonlyMap<string, IntakeField>,
  inGroup = false,
) {
  if (f.showIf) checkCondition(ctx, [...path, 'showIf'], f.showIf, earlier);
  if (f.type === 'upload' && f.optionalWhen) {
    checkCondition(ctx, [...path, 'optionalWhen'], f.optionalWhen, earlier);
  }
  checkOptions(ctx, path, f, earlier, inGroup);
  if ((f.type === 'number' || f.type === 'currency') && f.min > f.max) {
    problem(ctx, path, `"${f.key}" has min above max`);
  }
  if (f.type === 'grid') {
    for (const [list, name] of [
      [f.rows, 'row'],
      [f.columns, 'column'],
    ] as const) {
      const keys = list.map((r) => r.key);
      if (new Set(keys).size !== keys.length) problem(ctx, path, `"${f.key}" repeats a ${name}`);
    }
  }
  if (f.type === 'group') {
    if (f.minItems > f.maxItems) problem(ctx, path, `"${f.key}" has minItems above maxItems`);
    const inRow = new Map<string, IntakeField>();
    f.fields.forEach((sub, i) => {
      const subPath = [...path, 'fields', i];
      if (sub.key === 'id' || inRow.has(sub.key)) {
        problem(ctx, subPath, `"${f.key}" has a repeated or reserved field key "${sub.key}"`);
      }
      // A row field's condition reads an earlier field of its row or, failing that, an earlier
      // field of the form (the row's own field wins on a shared key, as intakeRowConditionHolds).
      checkField(ctx, subPath, sub, new Map([...earlier, ...inRow]), true);
      inRow.set(sub.key, sub);
    });
    for (const key of f.uniqueBy ?? []) {
      if (!inRow.has(key))
        problem(ctx, path, `"${f.key}" uniqueBy names a field it does not have: "${key}"`);
    }
    if (f.rowsFrom) {
      const source = earlier.get(f.rowsFrom.field);
      const key = inRow.get(f.rowsFrom.key);
      if (source?.type !== 'state' || !source.multiple) {
        problem(ctx, path, `"${f.key}" rowsFrom needs an earlier multiple state field`);
      }
      if (key?.type !== 'state' || key.multiple) {
        problem(ctx, path, `"${f.key}" rowsFrom needs a single state field of the row`);
      }
    }
  }
}

/** A `#rrggbb` colour's WCAG contrast against white. */
function contrastOnWhite(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 1.05 / (0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5) + 0.05);
}

/** White text sits on it, and it is text on white: WCAG AA (4.5) either way. */
const FormColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #1d4ed8')
  .transform((value) => value.toLowerCase())
  .refine(
    (value) => contrastOnWhite(value) >= 4.5,
    'Text would be hard to read. Pick a darker shade.',
  );

/**
 * Intake guide A SH-02.1: a form's own colours. `main`: headings, text and the step banner;
 * `accent`: buttons, links and highlights. A form without them has the firm's colours.
 */
export const FormColors = z.strictObject({ main: FormColor, accent: FormColor });
export type FormColors = z.infer<typeof FormColors>;

/**
 * A form definition. Checked as it is read: keys unique in the form (and in each group row),
 * conditions that read an earlier field with values it can have, options unique, and only the
 * last step is the review step (the API parses a definition with it before publishing a version).
 */
export const IntakeFormDefinition = z
  .object({
    /**
     * The service kind and the version: the API overwrites both from the IntakeForm row's columns
     * (the service's kind, IntakeForm.version) when it stores and when it returns a definition.
     */
    key: IntakeFormKey,
    version: z.number().int().min(1),
    title: Label,
    subtitle: Help.optional(),
    steps: z.array(IntakeStep).min(1).max(10),
    /** SH-02.1: the form's own colours (its Form Settings), added by the API as it returns it. */
    colors: FormColors.optional(),
  })
  .superRefine((definition, ctx) => {
    const fields = definition.steps
      .flatMap((step) => step.sections.flatMap((section) => section.fields))
      .reduce((n, f) => n + 1 + (f.type === 'group' ? f.fields.length : 0), 0);
    if (fields > INTAKE_LIMITS.maxFields) {
      problem(ctx, ['steps'], `A form has at most ${String(INTAKE_LIMITS.maxFields)} fields`);
      return;
    }
    const earlier = new Map<string, IntakeField>();
    const stepKeys = new Set<string>();
    definition.steps.forEach((step, s) => {
      const stepPath = ['steps', s];
      if (stepKeys.has(step.key)) problem(ctx, stepPath, `Step "${step.key}" is repeated`);
      stepKeys.add(step.key);
      if (step.review && s !== definition.steps.length - 1) {
        problem(ctx, stepPath, 'Only the last step can be the review step');
      }
      if (step.showIf) checkCondition(ctx, [...stepPath, 'showIf'], step.showIf, earlier);
      const sectionKeys = new Set<string>();
      step.sections.forEach((section, c) => {
        const sectionPath = [...stepPath, 'sections', c];
        if (sectionKeys.has(section.key)) {
          problem(ctx, sectionPath, `Section "${section.key}" is repeated`);
        }
        sectionKeys.add(section.key);
        if (section.showIf) {
          checkCondition(ctx, [...sectionPath, 'showIf'], section.showIf, earlier);
        }
        section.fields.forEach((f, i) => {
          const fieldPath = [...sectionPath, 'fields', i];
          if (earlier.has(f.key)) problem(ctx, fieldPath, `Field "${f.key}" is repeated`);
          checkField(ctx, fieldPath, f, earlier);
          earlier.set(f.key, f);
        });
      });
    });
  });
export type IntakeFormDefinition = z.infer<typeof IntakeFormDefinition>;

/** Every field of a step, in order. */
export const intakeStepFields = (step: IntakeStep): IntakeField[] =>
  step.sections.flatMap((s) => s.fields);

/** Every field of a form, in order. */
export const intakeFields = (definition: IntakeFormDefinition): IntakeField[] =>
  definition.steps.flatMap(intakeStepFields);

/**
 * What `{taxYear}` says while a form that asks its tax year has no answer yet (Intake guide A
 * AT-06.3): never a year the client did not choose.
 */
export const UNCHOSEN_TAX_YEAR = 'the tax year';

/** Whether the form asks its own tax year (Annual Tax and Quarterly Tax do). */
export const asksTaxYear = (definition: IntakeFormDefinition): boolean =>
  intakeFields(definition).some((f) => f.key === 'taxYear' && f.type === 'year');

/**
 * The text of a label, title or help with `{taxYear}` and `{firmName}` filled in. A placeholder
 * without a value stays as it is. The tax year may be words (`UNCHOSEN_TAX_YEAR`).
 */
export function fillIntakeText(
  value: string,
  values: { taxYear?: number | string | null; firmName?: string | null },
): string {
  return value.replace(/\{(taxYear|firmName)\}/g, (match, name: 'taxYear' | 'firmName') => {
    const v = values[name];
    return v === undefined || v === null ? match : String(v);
  });
}
