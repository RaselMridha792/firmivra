// Templates M19: the permission-grid cell each template route needs (what the roles guard reads).
// Using a template (preview) and a favorite need Templates view; saving, editing, archiving and
// sharing still need create, edit or delete.
import { METHOD_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { capabilityOfMethod, roleCan } from '@firmivra/types';
import { accessFor } from '../../src/auth/decorators.js';
import { TemplatesController } from '../../src/templates/templates.controller.js';

const reflector = new Reflector();
type Handler = keyof TemplatesController;
const cellOf = (handler: Handler) => {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type -- Nest metadata target
  const fn = TemplatesController.prototype[handler] as unknown as Function;
  const ctx = { getHandler: () => fn, getClass: () => TemplatesController } as never;
  const access = accessFor(reflector, ctx);
  const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, fn) as RequestMethod];
  return { module: access?.module, capability: access?.capability ?? capabilityOfMethod(method) };
};

describe('Templates M19: the grid cell of each template route', () => {
  it('use (preview) and favorites need Templates view', () => {
    for (const handler of ['preview', 'favorite', 'unfavorite'] as const) {
      expect([handler, cellOf(handler)]).toEqual([
        handler,
        { module: 'TEMPLATES', capability: 'VIEW' },
      ]);
    }
  });

  it('saving, editing, archiving and sharing keep their own capabilities', () => {
    expect(cellOf('create')).toEqual({ module: 'TEMPLATES', capability: 'CREATE' });
    expect(cellOf('archive')).toEqual({ module: 'TEMPLATES', capability: 'CREATE' });
    expect(cellOf('setShares')).toEqual({ module: 'TEMPLATES', capability: 'EDIT' });
    expect(cellOf('testSend')).toEqual({ module: 'TEMPLATES', capability: 'CREATE' });
  });

  it("the default grids: Manager and Tax Preparer use templates, Bookkeeper and Read Only don't", () => {
    const uses = (role: Parameters<typeof roleCan>[0]) =>
      roleCan(role, 'TEMPLATES', cellOf('preview').capability!);
    expect(uses('MANAGER')).toBe(true);
    expect(uses('TAX_PREPARER')).toBe(true);
    expect(uses('BOOKKEEPER')).toBe(false);
    expect(uses('READ_ONLY')).toBe(false);
    expect(roleCan('MANAGER', 'TEMPLATES', cellOf('create').capability!)).toBe(false);
  });
});
