import type { IntakeFormDefinition } from '../definition.js';
import { BUSINESS_STRUCTURES, MONTHS, QUARTERS, US_STATES } from '../options.js';
import {
  address,
  f,
  flagging,
  has,
  is,
  opts,
  quarterColumns,
  R,
  rows,
  rowsWith,
  section,
  step,
} from './build.js';
import { scheduleSection } from './schedule.js';

// Quarterly Tax (the "File Business Quarterly Taxes" card): docs/specs/NOTES-begin-online.md
// section 4, mockups `business Information.png`, `Taxes & Income.png`, `Business Expenses.png`
// and `Review & Submit.png`. The quarters and last year's income are asked once (step 1 and step 2
// asked both twice; R11 question 3). The agreement, name, title and signature come from the firm's
// agreements (R14), not from this definition. The tax year is asked as its dates and calendar or
// fiscal; the mockup's free-text "What is your business's tax year?" said the same again.

const quarterRows = rows({ q1: QUARTERS.Q1, q2: QUARTERS.Q2, q3: QUARTERS.Q3, q4: QUARTERS.Q4 });

/** Intake guide A QT-02.2: federal payments only for the quarters chosen on Step 1 (QT-01.4). */
const federalPayments = (['Q1', 'Q2', 'Q3', 'Q4'] as const).flatMap((q) => {
  const key = q.toLowerCase();
  const showIf = has('quarters', [q]);
  return [
    f.currency(`${key}FederalAmount`, `${QUARTERS[q]} Amount Paid`, { showIf }),
    f.date(`${key}FederalDate`, `${QUARTERS[q]} Date Paid`, { showIf }),
  ];
});

/**
 * Intake guide A (#74): local payments per quarter chosen on Step 1, to the city or county agency
 * named there, as federal and state payments are asked.
 */
const localPayments = (['Q1', 'Q2', 'Q3', 'Q4'] as const).flatMap((q) => {
  const key = q.toLowerCase();
  const showIf = has('quarters', [q]);
  return [
    f.currency(`${key}LocalAmount`, `${QUARTERS[q]} Amount Paid`, { showIf }),
    f.date(`${key}LocalDate`, `${QUARTERS[q]} Date Paid`, { showIf }),
  ];
});

/**
 * One state's estimated payments: the amount and date of each quarter chosen on Step 1 (Intake
 * guide A QT-02.2; a row field's condition reads the form's earlier answer).
 */
const statePayments = (['Q1', 'Q2', 'Q3', 'Q4'] as const).flatMap((q) => {
  const key = q.toLowerCase();
  const showIf = has('quarters', [q]);
  return [
    f.currency(`${key}Amount`, `${QUARTERS[q]} Amount Paid`, { showIf }),
    f.date(`${key}Date`, `${QUARTERS[q]} Date Paid`, { showIf }),
  ];
});

export const QUARTERLY_TAX_FORM: IntakeFormDefinition = {
  key: 'QUARTERLY_TAX',
  version: 1,
  title: 'Quarterly Tax Intake Form',
  subtitle:
    "Let's get started! Please provide the information below so we can prepare your business quarterly tax estimate or filing accurately.",
  steps: [
    step('business', 'Business Information', [
      section(
        'business',
        'Business Information',
        [
          f.text('businessName', 'Business Legal Name', {
            ...R,
            placeholder: 'Enter your business legal name (as registered with the state)',
          }),
          f.text('dba', 'Doing Business As (DBA) (if applicable)', {
            placeholder: 'Enter your DBA (if applicable)',
          }),
          f.ein('ein', 'Business EIN', R),
          f.phone('phone', 'Business Phone Number', R),
          f.email('email', 'Business Email Address', R),
          f.url('website', 'Business Website (if applicable)'),
          ...address('', 'Business Address', R),
        ],
        { subtitle: 'Tell us about your business.' },
      ),
      section(
        'ownership',
        'Business Structure & Ownership',
        [
          // Not on the step 1 mockup, but its review page shows "Owner Name" and a lead needs a
          // person to contact.
          f.text('fullName', 'Your Full Name', {
            ...R,
            placeholder: 'First and Last Name',
            help: 'The owner, or the person we should contact about this filing.',
          }),
          f.radio(
            'businessStructure',
            'Business Structure (Select one)',
            opts(BUSINESS_STRUCTURES),
            R,
          ),
          f.text('businessStructureOther', 'Please specify', {
            ...R,
            showIf: is('businessStructure', 'OTHER'),
          }),
          f.yesNo('hasPartners', 'Are there business partners or owners?', R),
          f.textarea(
            'ownerDetails',
            "If yes, please provide each owner/partner's name, title, and ownership percentage.",
            {
              placeholder: 'Enter owner/partner details (e.g., John Smith - 50%, Jane Doe - 50%).',
              showIf: is('hasPartners', true),
            },
          ),
          f.text('taxContact', 'Primary Contact for Tax Matters (if different from above)', {
            placeholder: 'Enter name, title, email, and phone number',
          }),
        ],
        { subtitle: 'Tell us about your business structure and ownership.' },
      ),
      section('industry', 'Business Industry & Services', [
        f.textarea(
          'productsOrServices',
          'What type of product(s) or service(s) does your business provide?',
          {
            ...R,
            placeholder:
              'e.g., retail sales, consulting, construction, real estate, food service, online products, professional services, etc.',
          },
        ),
      ]),
      section(
        'quarterly',
        'Quarterly Tax Information',
        [
          // Intake Review 3 QT: the tax year is asked on Step 1, with the quarters.
          f.year('taxYear', 'Tax Year', {
            ...R,
            help: 'The year these quarterly payments are for.',
          }),
          f.checkboxes(
            'quarters',
            'Which quarter(s) are you filing for? (Select all that apply)',
            opts(QUARTERS),
            R,
          ),
          f.yesNo(
            'firstTimeQuarterly',
            'Is this your first time filing business quarterly taxes?',
            R,
          ),
          // Intake guide A QT-01.2 and QT-02.1: what the client needs, and for which agencies,
          // asked here once; Step 2 and the review reuse them (QT-02.4).
          f.checkboxes(
            'serviceScope',
            'What do you need for these quarter(s)? (Select all that apply)',
            opts({
              PREPARATION: 'Prepare my quarterly estimate or return',
              FILING: 'File the return or form for me',
              ESTIMATED_PAYMENT: 'Make or schedule an estimated tax payment',
              OTHER: 'Something else',
            }),
            R,
          ),
          f.text('serviceScopeOther', 'Please describe what you need', {
            ...R,
            showIf: has('serviceScope', ['OTHER']),
          }),
          f.checkboxes(
            'jurisdictions',
            'Which tax agencies is this for? (Select all that apply)',
            flagging(
              opts({
                FEDERAL: 'Federal (IRS)',
                STATE: 'State',
                LOCAL: 'Local (city or county)',
                NOT_SURE: 'Not sure, please review',
              }),
              ['NOT_SURE'],
            ),
            R,
          ),
          f.states('jurisdictionStates', 'Which state(s)?', {
            ...R,
            showIf: has('jurisdictions', ['STATE']),
          }),
          f.text('localAgency', 'Which city or county tax agency?', {
            ...R,
            showIf: has('jurisdictions', ['LOCAL']),
          }),
          f.checkboxes(
            'estimatedPaidTo',
            "Have you already paid estimated taxes for the quarter(s) you're filing? (Select all that apply)",
            // Intake guide A QT-02.4: only the agencies chosen above ("Not sure" keeps the IRS:
            // it needs nothing more from Step 1); "No payments yet" is never ticked with a "Yes".
            [
              {
                value: 'FEDERAL',
                label: 'Yes, to the IRS (federal)',
                showIf: has('jurisdictions', ['FEDERAL', 'NOT_SURE']),
              },
              { value: 'STATE', label: 'Yes, to a state', showIf: has('jurisdictions', ['STATE']) },
              {
                value: 'LOCAL',
                label: 'Yes, to a city or county',
                showIf: has('jurisdictions', ['LOCAL']),
              },
              { value: 'NONE', label: 'No payments yet', exclusive: true },
              { value: 'NOT_SURE', label: 'Not sure', flag: true },
            ],
            { ...R, help: 'You enter the amounts and dates on the next step.' },
          ),
        ],
        { subtitle: 'Help us understand your quarterly tax situation.' },
      ),
      section(
        'years',
        'Prior Year & Current Year Information',
        [
          f.yesNo('filedBefore', 'Have you filed business tax returns in the past?', R),
          f.currency(
            'expectedIncome',
            'What is your expected total business income for the current tax year?',
            R,
          ),
          f.yesNo(
            'expectsChanges',
            'Do you anticipate any significant changes to your income, expenses, or business structure this year?',
            R,
          ),
          f.textarea('changesDetails', 'If yes, please explain.', {
            placeholder:
              'e.g., expansion, new location, major equipment purchase, change in ownership, etc.',
            showIf: is('expectsChanges', true),
          }),
        ],
        { subtitle: 'Help us get a complete picture of your business.' },
      ),
      section(
        'records',
        'Accounting & Recordkeeping',
        [
          f.text('accountingSoftware', 'Which accounting software do you use? (if any)', {
            placeholder: 'e.g., QuickBooks, Xero, FreshBooks, Excel, or None',
          }),
          f.text('trackingMethod', 'How do you track your income and expenses?', {
            ...R,
            placeholder:
              'e.g., accounting software, spreadsheets, bank records, other (please specify)',
          }),
          f.radio(
            'recordsOrganized',
            'Are your financial records up to date and organized?',
            opts({
              YES: 'Yes',
              SOMEWHAT: 'Somewhat',
              NO: 'No',
              NEED_ASSISTANCE: 'Need assistance',
            }),
            R,
          ),
        ],
        { subtitle: 'Tell us about your financial records.' },
      ),
      section(
        'additional',
        'Additional Information',
        [
          f.yesNo('multipleLocations', 'Do you have multiple business locations?', R),
          f.yesNo('multipleStates', 'Do you operate in multiple states?', R),
          f.textarea('comments', 'Is there anything else you would like us to know?', {
            placeholder: 'e.g., seasonal business, upcoming changes, specific tax questions, etc.',
          }),
          f.info(
            'businessNote',
            'Why we ask',
            'Your information helps us prepare your quarterly taxes accurately and keep your business compliant.',
          ),
        ],
        { subtitle: 'Is there anything else we should know?' },
      ),
    ]),

    step(
      'taxesIncome',
      // Intake Review 3 QT: the step names as the review lists them (Step 2 of 4: Taxes and Income).
      'Taxes and Income',
      [
        // QT-02.4: the tax year comes from Step 1; only calendar or fiscal is asked here.
        section('filingPeriod', 'Filing Period for {taxYear}', [
          f.radio(
            'calendarYear',
            'Do you file your taxes on a calendar year (Jan-Dec)?',
            opts({ CALENDAR: 'Yes', FISCAL: 'No (I use a fiscal year)' }),
            R,
          ),
          f.select(
            'fiscalStartMonth',
            'If you use a fiscal year, please enter the start month.',
            opts(MONTHS),
            { ...R, showIf: is('calendarYear', 'FISCAL') },
          ),
        ]),
        section('federalPayments', 'Estimated Federal Tax Payments', federalPayments, {
          subtitle:
            'Enter the estimated federal tax payments you already made for the quarter(s) you chose. Leave a quarter blank if you did not pay it.',
          showIf: has('estimatedPaidTo', ['FEDERAL']),
        }),
        section(
          'grossReceipts',
          'Business Income (Gross Receipts)',
          [
            f.grid('grossReceipts', 'Business Income (Gross Receipts)', quarterRows, [
              { key: 'amount', label: 'Amount', type: 'currency' },
            ]),
            f.yesNo('multipleStreams', 'Does your business have multiple income streams?', R),
            f.textarea(
              'streamsDetails',
              'If yes, please describe (e.g., product sales, services, rental income, etc.).',
              {
                placeholder: 'Enter details about your income sources.',
                showIf: is('multipleStreams', true),
              },
            ),
          ],
          { subtitle: 'Enter your total business income (sales/receipts) for each quarter.' },
        ),
        section(
          'statePayments',
          'Estimated State Tax Payments',
          [
            f.group(
              'statePayments',
              'Estimated State Tax Payments',
              [f.state('state', 'State', R), ...statePayments],
              {
                ...R,
                itemLabel: 'State',
                addLabel: 'Add Another State',
                // One row for every state and DC (#74 review, Dec 17).
                maxItems: Object.keys(US_STATES).length,
                // QT-02.4: one row per state chosen on Step 1, never typed again.
                rowsFrom: { field: 'jurisdictionStates', key: 'state' },
              },
            ),
          ],
          {
            subtitle:
              'Enter the estimated state tax payments you already made for the quarter(s) you chose. Leave a quarter blank if you did not pay it.',
            showIf: has('estimatedPaidTo', ['STATE']),
          },
        ),
        section('localPayments', 'Estimated Local Tax Payments', localPayments, {
          subtitle:
            'Enter the estimated payments you already made to the city or county tax agency you named on Step 1, for the quarter(s) you chose. Leave a quarter blank if you did not pay it.',
          showIf: has('estimatedPaidTo', ['LOCAL']),
        }),
        section(
          'payrollWages',
          'Estimated Payroll (Wages) per Quarter',
          [
            f.grid('payrollWages', 'Estimated Payroll (Wages) per Quarter', quarterRows, [
              { key: 'amount', label: 'Total Wages Paid', type: 'currency' },
            ]),
          ],
          { subtitle: 'Enter total wages paid (or expected to be paid) for each quarter.' },
        ),
        section(
          'payrollTaxes',
          'Estimated Payroll Taxes Paid',
          [
            f.grid(
              'payrollTaxes',
              'Estimated Payroll Taxes Paid',
              rows({
                socialSecurity: 'Social Security (6.2%)',
                medicare: 'Medicare (1.45%)',
                futa: 'Federal Unemployment (FUTA)',
                suta: 'State Unemployment (SUTA)',
                other: 'Other Payroll Taxes',
              }),
              quarterColumns,
            ),
          ],
          { subtitle: 'Enter any payroll taxes you have already paid for the current tax year.' },
        ),
        section(
          'priorYear',
          'Prior Year Information',
          [
            // QT-02.3: earlier-year numbers the client may not have, or that do not apply.
            f.radio(
              'lastYearKnown',
              'Do you know your business income and tax for your last completed tax year?',
              flagging(
                opts({
                  KNOWN: 'Yes',
                  NOT_APPLICABLE: 'Not applicable (no earlier tax year)',
                  NOT_SURE: 'Not sure',
                }),
                ['NOT_SURE'],
              ),
              R,
            ),
            f.currency(
              'lastYearIncome',
              'What was your total business income for your last completed tax year?',
              { ...R, showIf: is('lastYearKnown', 'KNOWN') },
            ),
            f.currency(
              'lastYearLiability',
              'What was your total business tax liability for your last completed tax year?',
              {
                ...R,
                help: '(This may be from your business return or your personal return, depending on your structure.)',
                showIf: is('lastYearKnown', 'KNOWN'),
              },
            ),
            f.yesNo(
              'filedLastYear',
              'Did you file a business tax return for the last tax year?',
              R,
            ),
            f.text(
              'lastYearForm',
              'If yes, what form did you file? (e.g., 1120, 1120-S, 1065, Schedule C, etc.)',
              {
                placeholder: 'Enter form number (e.g., 1120, 1120-S, 1065, Schedule C)',
                showIf: is('filedLastYear', true),
              },
            ),
          ],
          { subtitle: 'This helps us ensure your estimated tax is calculated correctly.' },
        ),
        section(
          'additionalTax',
          'Additional Tax Information',
          [
            f.textarea('additionalTaxInfo', 'Additional Tax Information', {
              placeholder:
                'e.g., tax credits, industry-specific taxes, local taxes, or other relevant details.',
            }),
          ],
          {
            subtitle:
              'Please share any other information that may be relevant to your quarterly tax filing.',
          },
        ),
        section(
          'incomeDocuments',
          'Upload Supporting Documents for Business Income, Wages & Taxes',
          [
            f.upload('incomeDocuments', 'Supporting Documents for Business Income, Wages & Taxes', {
              help: 'Upload bank statements, payment confirmations, payroll reports, 940/941 receipts, estimated tax payment confirmations, and any other documents that support the information entered on this page. Please label each file with the quarter it relates to (e.g., Q1 {taxYear} Federal Payment).',
            }),
          ],
        ),
      ],
      {
        subtitle:
          "Provide your tax payment information and income details for the quarter(s) you're filing.",
      },
    ),

    step(
      'expenses',
      'Business Expenses',
      [
        section(
          'expenses',
          'Business Expenses for Each Quarter',
          [
            f.grid(
              'expenses',
              'Business Expenses for Each Quarter',
              rowsWith('help', [
                [
                  'cogs',
                  'Cost of Goods Sold (COGS)',
                  'Direct costs to produce or purchase products for resale',
                ],
                ['office', 'Office & Supplies', 'Office supplies, software, postage, etc.'],
                ['rent', 'Rent / Lease', 'Office, equipment, or property rent'],
                ['utilities', 'Utilities', 'Electricity, water, gas, internet, phone, etc.'],
                [
                  'vehicleTravel',
                  'Vehicle / Travel',
                  'Fuel, repairs, maintenance, travel expenses',
                ],
                ['meals', 'Meals & Entertainment', 'Business meals and client entertainment'],
                ['payroll', 'Payroll & Contractor Payments', 'Wages, salaries, 1099 contractors'],
                ['professional', 'Professional Services', 'Legal, accounting, consulting, etc.'],
                [
                  'marketing',
                  'Marketing & Advertising',
                  'Ads, promotions, website, social media, etc.',
                ],
                ['insurance', 'Insurance', "Business liability, workers' comp, etc."],
                ['repairs', 'Repairs & Maintenance', 'Equipment, vehicles, property repairs'],
                [
                  'taxesLicenses',
                  'Taxes & Licenses',
                  'Business licenses, permits, state/local taxes',
                ],
                ['interest', 'Interest', 'Business loan interest, credit card interest'],
                ['depreciation', 'Depreciation', 'Depreciation of equipment and assets'],
                ['other', 'Other Deductions & Expenses', 'Other business expenses (specify below)'],
              ]),
              quarterColumns,
              { totalLabel: 'Total Business Expenses' },
            ),
          ],
          {
            subtitle:
              'Enter your total deductible business expenses for each quarter. If a category does not apply, enter $0.',
          },
        ),
        section('expenseDocuments', 'Upload Supporting Documents for Expenses (All Quarters)', [
          f.upload('expenseDocuments', 'Supporting Documents for Expenses (All Quarters)', {
            help: 'Upload receipts, invoices, statements, and other documents that support the expenses entered above. Please label each file with the quarter it relates to (e.g., Q1 {taxYear} Office Supplies).',
          }),
        ]),
        section(
          'expenseNotes',
          'Additional Notes (Optional)',
          [
            f.textarea('expenseNotes', 'Additional Notes (Optional)', {
              placeholder:
                'e.g., explanation of large expenses, seasonal costs, or items listed in "Other."',
            }),
          ],
          {
            subtitle:
              'If you need to provide more details about your expenses, one-time costs, or anything else, please include them here.',
          },
        ),
        scheduleSection,
      ],
      { subtitle: 'Business Expenses for Each Quarter' },
    ),

    step(
      'review',
      'Review and Submit',
      [
        section('additionalDocuments', 'Upload Additional Supporting Documents (Optional)', [
          f.upload('additionalDocuments', 'Additional Supporting Documents (Optional)', {
            help: 'Upload any other documents that support your quarterly filing.',
          }),
        ]),
      ],
      {
        review: true,
        subtitle:
          'Please review all the information below to ensure everything is correct before signing and submitting.',
      },
    ),
  ],
};
