import { describe, expect, it, mock } from 'bun:test';

import Roles from '../src/index';

describe('Roles', () => {
  it('resolves inherited permissions in constructor', () => {
    const roles = new Roles({
      guest: ['posts.read'],
      registered: ['_.guest', 'comments.create'],
      admin: ['_.registered', 'users.*'],
    });

    expect(roles.rolePermissionMapping.admin).toEqual({
      'posts.read': true,
      'comments.create': true,
      'users.*': true,
    });
  });

  it('appends existing roles and adds new ones', () => {
    const roles = new Roles({
      guest: ['posts.read'],
      admin: ['users.read'],
    });

    roles.append({
      admin: ['users.write'],
      editor: ['posts.write'],
    });

    expect(roles.rolePermissionMapping.admin).toEqual({
      'users.read': true,
      'users.write': true,
    });
    expect(roles.rolePermissionMapping.editor).toEqual({
      'posts.write': true,
    });
  });

  it('allows access through direct role permissions', async () => {
    const roles = new Roles({
      admin: ['posts.delete'],
    });

    await expect(roles.checkPermission('posts.delete', { user: { roles: ['admin'] } })).resolves.toBe(true);
  });

  it('allows access through wildcard permissions', async () => {
    const roles = new Roles({
      admin: ['posts.*'],
    });

    await expect(roles.checkPermission('posts.delete', { user: { roles: ['admin'] } })).resolves.toBe(true);
  });

  it('allows owner check when the resource belongs to the user', async () => {
    const roles = new Roles({
      owner: ['posts.delete'],
    });

    await expect(
      roles.checkPermission('posts.delete', {
        user: { userId: 7, roles: ['registered'] },
        objectToCheck: { userId: 7 },
      }),
    ).resolves.toBe(true);
  });

  it('loads the target object from db when tableName is provided', async () => {
    const first = mock(async () => ({ userId: 9 }));
    const where = mock(() => ({ first }));
    const db = mock(() => ({ where }));

    const roles = new Roles({
      owner: ['posts.delete'],
    });

    await expect(
      roles.checkPermission('posts.delete', {
        c: {
          req: { param: () => '15' },
          var: { user: { userId: 9 }, db },
        },
        tableName: 'posts',
      }),
    ).resolves.toBe(true);

    expect(db).toHaveBeenCalledWith('posts');
    expect(where).toHaveBeenCalledWith({ id: '15' });
    expect(first).toHaveBeenCalled();
  });

  it('middleware checks permission and calls next', async () => {
    const roles = new Roles({
      admin: ['posts.read'],
    });
    const next = mock(async () => undefined);

    const middleware = roles.checkPermissionMiddleware('posts.read');
    await middleware(
      {
        var: { user: { roles: ['admin'] } },
      },
      next,
    );

    expect(next).toHaveBeenCalled();
  });

  it('rolesMiddleware uses preloaded objectToCheck for owner access', async () => {
    const roles = new Roles({
      owner: ['posts.delete'],
    });
    const next = mock(async () => undefined);

    roles.addRoutePermissions({
      'DELETE /posts/:id': ['posts.delete'],
    });

    await roles.rolesMiddleware(
      {
        req: {
          raw: { method: 'DELETE' },
          matchedRoutes: [{ path: '/posts/:id' }],
        },
        var: {
          user: { userId: 11, roles: ['registered'] },
          objectToCheck: { userId: 11 },
        },
      },
      next,
    );

    expect(next).toHaveBeenCalled();
  });

  it('throws Error when permission is missing', async () => {
    const roles = new Roles({
      guest: ['posts.read'],
    });

    let caught: unknown;
    try {
      await roles.checkPermission('posts.delete', { user: { roles: ['guest'] } });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toContain('ACCESS_DENIED');
  });
});

it('does not grant virtual owner permissions for two null ids', () => {
  const roles = new Roles({ owner: ['posts.patch'] });
  expect(() => roles.checkAccess({
    user: { userId: null as any },
    objectToCheck: { userId: null },
    permissions: ['posts.patch'],
  })).toThrow('ACCESS_DENIED');
});
