import { describe, expect, it } from 'vitest';
import {
  CreateEsignFolderBody,
  EsignFolderFilter,
  ListEsignFoldersQuery,
  ListEsignTemplatesQuery,
  MoveToEsignFolderBody,
} from '../../src/esign/index.js';

// FS-R35: the folder contracts.
const ID = '0199b6a1-0000-7000-8000-0000000000f1';

describe('Firm Sign folders (FS-R35)', () => {
  it('lists A–Z by name unless asked otherwise', () => {
    expect(ListEsignFoldersQuery.parse({ kind: 'TEMPLATE' })).toEqual({
      kind: 'TEMPLATE',
      sort: 'name',
      direction: 'asc',
    });
    expect(ListEsignFoldersQuery.safeParse({ kind: 'OTHER' }).success).toBe(false);
  });

  it('needs a name of at most 80 characters, trimmed', () => {
    expect(CreateEsignFolderBody.safeParse({ name: '   ', kind: 'DRAFT' }).success).toBe(false);
    expect(CreateEsignFolderBody.safeParse({ name: 'x'.repeat(81), kind: 'DRAFT' }).success).toBe(
      false,
    );
    expect(CreateEsignFolderBody.parse({ name: ' Synthetic ', kind: 'SIGNED' }).name).toBe(
      'Synthetic',
    );
  });

  it('moves into a folder or out of it (null), and filters by one folder or none', () => {
    expect(MoveToEsignFolderBody.parse({ folderId: null })).toEqual({ folderId: null });
    expect(MoveToEsignFolderBody.safeParse({ folderId: 'nope' }).success).toBe(false);
    expect(EsignFolderFilter.parse('none')).toBe('none');
    expect(EsignFolderFilter.parse(ID)).toBe(ID);
    expect(
      ListEsignTemplatesQuery.parse({ folderId: ID, sort: 'name', direction: 'desc' }),
    ).toMatchObject({ folderId: ID, sort: 'name', direction: 'desc' });
  });
});
