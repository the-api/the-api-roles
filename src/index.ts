type RolePermissions = Record<string, string[]>;
type PermissionLookup = Record<string, true>;
type RolePermissionMapping = Record<string, PermissionLookup>;

type ContextLike = {
  req?: {
    raw?: { method?: string };
    matchedRoutes?: Array<{ path: string }>;
    param?: (name?: string) => string | Record<string, string | undefined> | undefined;
  };
  var?: {
    user?: { roles?: string[]; userId?: string | number; [key: string]: unknown };
    db?: (tableName: string) => {
      where: (query: Record<string, unknown>) => { first: () => Promise<Record<string, unknown> | undefined> };
    };
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

type CheckPermissionOptions = {
  c?: ContextLike;
  user?: { roles?: string[]; userId?: string | number; [key: string]: unknown };
  tableName?: string;
  idParamName?: string;
  objectToCheck?: Record<string, unknown> | Promise<Record<string, unknown> | undefined> | undefined;
  objectToCheckUserKey?: string;
};

class AccessDeniedError extends Error {
  status = 403;
  statusCode = 403;

  constructor(message: string) {
    super(message);
    this.name = 'AccessDeniedError';
  }
}

class Roles {
  roleDefinitions: RolePermissions = {};
  rolePermissionMapping: RolePermissionMapping = {};
  routePermissions: RolePermissions = {};

  constructor(roleDefinitions: RolePermissions = {}) {
    this.init(roleDefinitions);
  }

  init(roleDefinitions: RolePermissions = this.roleDefinitions) {
    this.roleDefinitions = Object.entries(roleDefinitions).reduce<RolePermissions>((acc, [roleName, permissions]) => {
      acc[roleName] = [...permissions];
      return acc;
    }, {});

    const visited = new Set<string>();
    const resolving = new Set<string>();

    const resolveRole = (roleName: string): PermissionLookup => {
      if (visited.has(roleName)) return this.rolePermissionMapping[roleName] || {};
      if (resolving.has(roleName)) {
        throw new Error(`CYCLIC_ROLE_INHERITANCE: ${roleName}`);
      }

      resolving.add(roleName);

      const permissions = this.roleDefinitions[roleName] || [];
      const resolved = permissions.reduce<PermissionLookup>((acc, permission) => {
        const inheritedRole = permission.match(/^_\.(.+)$/)?.[1];
        if (inheritedRole) {
          return { ...acc, ...resolveRole(inheritedRole) };
        }

        acc[permission] = true;
        return acc;
      }, {});

      resolving.delete(roleName);
      visited.add(roleName);
      this.rolePermissionMapping[roleName] = resolved;
      return resolved;
    };

    this.rolePermissionMapping = {};
    Object.keys(this.roleDefinitions).forEach(resolveRole);
    return this.rolePermissionMapping;
  }

  extend(newRoles: RolePermissions) {
    const merged = { ...this.roleDefinitions };

    for (const [roleName, permissions] of Object.entries(newRoles)) {
      merged[roleName] = [...(merged[roleName] || []), ...permissions];
    }

    this.init(merged);
    return this;
  }

  addRoutePermissions(routePermissions: RolePermissions) {
    for (const [routeKey, permissions] of Object.entries(routePermissions)) {
      if (!this.routePermissions[routeKey]) this.routePermissions[routeKey] = [];
      this.routePermissions[routeKey] = this.routePermissions[routeKey].concat(permissions);
    }
  }

  getPermissions(roles: string[] = []) {
    if (!Array.isArray(roles)) return {};

    return roles.reduce<PermissionLookup>((acc, roleName) => {
      return { ...acc, ...(this.rolePermissionMapping[roleName] || {}) };
    }, {});
  }

  checkWildcardPermissions({ key, permissions }: { key: string; permissions: Record<string, unknown> }) {
    if (!key || !permissions) return false;
    return !!(permissions['*'] || permissions[key] || permissions[key.replace(/\..*/, '.*')]);
  }

  checkAccess({
    permissions: rawPermissions,
    user,
    objectToCheck,
    objectToCheckUserKey = 'userId',
  }: {
    permissions: Array<string | undefined> | Array<Array<string | undefined>>;
    user?: { roles?: string[]; userId?: string | number; [key: string]: unknown };
    objectToCheck?: Record<string, unknown>;
    objectToCheckUserKey?: string;
  }) {
    const permissions = rawPermissions.flat(2).filter(Boolean) as string[];
    if (!permissions.length) return true;

    const userRoles = Array.isArray(user?.roles) ? user.roles.filter((role) => role !== 'owner') : [];
    const userPermissions = this.getPermissions(userRoles);
    const ownerPermissions = this.rolePermissionMapping.owner || {};
    const userId = user?.userId;
    const objectOwnerId = objectToCheck?.[objectToCheckUserKey] as string | number | undefined;

    const hasPermission = (availablePermissions: PermissionLookup) => {
      if (availablePermissions['*']) return true;
      return permissions.some((permission) => this.checkWildcardPermissions({ key: permission, permissions: availablePermissions }));
    };

    if (hasPermission(userPermissions)) return true;

    if (userId !== undefined && objectOwnerId !== undefined && userId === objectOwnerId && hasPermission(ownerPermissions)) {
      return true;
    }

    throw new AccessDeniedError(`ACCESS_DENIED: ${JSON.stringify({ permissions, user })}`);
  }

  async loadObjectToCheck({
    c,
    tableName,
    idParamName = 'id',
    objectToCheck,
  }: Pick<CheckPermissionOptions, 'c' | 'tableName' | 'idParamName' | 'objectToCheck'>) {
    if (objectToCheck !== undefined) return await objectToCheck;
    if (!tableName) return undefined;

    const db = c?.var?.db;
    if (typeof db !== 'function') {
      throw new Error('DB_NOT_AVAILABLE');
    }

    const paramValue = c?.req?.param?.(idParamName);
    const id = typeof paramValue === 'string' ? paramValue : paramValue?.[idParamName];

    return await db(tableName).where({ id }).first();
  }

  async checkPermission(permission: string, options: CheckPermissionOptions = {}) {
    const c = options.c;
    const user = options.user || c?.var?.user;
    const objectToCheck = await this.loadObjectToCheck(options);

    return this.checkAccess({
      permissions: [permission],
      user,
      objectToCheck,
      objectToCheckUserKey: options.objectToCheckUserKey,
    });
  }

  checkPermissionMiddleware(permission: string, tableName?: string, idParamName?: string) {
    return async (c: ContextLike, next: () => Promise<unknown>) => {
      await this.checkPermission(permission, { c, tableName, idParamName });
      await next();
    };
  }

  async rolesMiddleware(c: ContextLike, next: () => Promise<unknown>) {
    const endpoints = (c.req?.matchedRoutes || [])
      .map((item) => item.path)
      .filter((path) => path !== '/*')
      .map((path) => `${c.req?.raw?.method || 'GET'} ${path}`);

    const permissions = endpoints.map((endpoint) => this.routePermissions[endpoint]);

    this.checkAccess({
      permissions,
      user: c.var?.user,
    });

    await next();
  }
}

const roles = new Roles();

export { AccessDeniedError, Roles, roles };

export type { CheckPermissionOptions, ContextLike, RolePermissionMapping, RolePermissions };
