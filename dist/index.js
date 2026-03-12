// src/index.ts
class AccessDeniedError extends Error {
  status = 403;
  statusCode = 403;
  constructor(message) {
    super(message);
    this.name = "AccessDeniedError";
  }
}

class Roles {
  roleDefinitions = {};
  rolePermissionMapping = {};
  routePermissions = {};
  constructor(roleDefinitions = {}) {
    this.init(roleDefinitions);
  }
  init(roleDefinitions = this.roleDefinitions) {
    this.roleDefinitions = Object.entries(roleDefinitions).reduce((acc, [roleName, permissions]) => {
      acc[roleName] = [...permissions];
      return acc;
    }, {});
    const visited = new Set;
    const resolving = new Set;
    const resolveRole = (roleName) => {
      if (visited.has(roleName))
        return this.rolePermissionMapping[roleName] || {};
      if (resolving.has(roleName)) {
        throw new Error(`CYCLIC_ROLE_INHERITANCE: ${roleName}`);
      }
      resolving.add(roleName);
      const permissions = this.roleDefinitions[roleName] || [];
      const resolved = permissions.reduce((acc, permission) => {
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
  extend(newRoles) {
    const merged = { ...this.roleDefinitions };
    for (const [roleName, permissions] of Object.entries(newRoles)) {
      merged[roleName] = [...merged[roleName] || [], ...permissions];
    }
    this.init(merged);
    return this;
  }
  addRoutePermissions(routePermissions) {
    for (const [routeKey, permissions] of Object.entries(routePermissions)) {
      if (!this.routePermissions[routeKey])
        this.routePermissions[routeKey] = [];
      this.routePermissions[routeKey] = this.routePermissions[routeKey].concat(permissions);
    }
  }
  getPermissions(roles = []) {
    if (!Array.isArray(roles))
      return {};
    return roles.reduce((acc, roleName) => {
      return { ...acc, ...this.rolePermissionMapping[roleName] || {} };
    }, {});
  }
  checkWildcardPermissions({ key, permissions }) {
    if (!key || !permissions)
      return false;
    return !!(permissions["*"] || permissions[key] || permissions[key.replace(/\..*/, ".*")]);
  }
  checkAccess({
    permissions: rawPermissions,
    user,
    objectToCheck,
    objectToCheckUserKey = "userId"
  }) {
    const permissions = rawPermissions.flat(2).filter(Boolean);
    if (!permissions.length)
      return true;
    const userRoles = Array.isArray(user?.roles) ? user.roles.filter((role) => role !== "owner") : [];
    const userPermissions = this.getPermissions(userRoles);
    const ownerPermissions = this.rolePermissionMapping.owner || {};
    const userId = user?.userId;
    const objectOwnerId = objectToCheck?.[objectToCheckUserKey];
    const hasPermission = (availablePermissions) => {
      if (availablePermissions["*"])
        return true;
      return permissions.some((permission) => this.checkWildcardPermissions({ key: permission, permissions: availablePermissions }));
    };
    if (hasPermission(userPermissions))
      return true;
    if (userId !== undefined && objectOwnerId !== undefined && userId === objectOwnerId && hasPermission(ownerPermissions)) {
      return true;
    }
    throw new AccessDeniedError(`ACCESS_DENIED: ${JSON.stringify({ permissions, user })}`);
  }
  async loadObjectToCheck({
    c,
    tableName,
    idParamName = "id",
    objectToCheck
  }) {
    if (objectToCheck !== undefined)
      return await objectToCheck;
    if (!tableName)
      return;
    const db = c?.var?.db;
    if (typeof db !== "function") {
      throw new Error("DB_NOT_AVAILABLE");
    }
    const paramValue = c?.req?.param?.(idParamName);
    const id = typeof paramValue === "string" ? paramValue : paramValue?.[idParamName];
    return await db(tableName).where({ id }).first();
  }
  async checkPermission(permission, options = {}) {
    const c = options.c;
    const user = options.user || c?.var?.user;
    const objectToCheck = await this.loadObjectToCheck(options);
    return this.checkAccess({
      permissions: [permission],
      user,
      objectToCheck,
      objectToCheckUserKey: options.objectToCheckUserKey
    });
  }
  checkPermissionMiddleware(permission, tableName, idParamName) {
    return async (c, next) => {
      await this.checkPermission(permission, { c, tableName, idParamName });
      await next();
    };
  }
  async rolesMiddleware(c, next) {
    const endpoints = (c.req?.matchedRoutes || []).map((item) => item.path).filter((path) => path !== "/*").map((path) => `${c.req?.raw?.method || "GET"} ${path}`);
    const permissions = endpoints.map((endpoint) => this.routePermissions[endpoint]);
    this.checkAccess({
      permissions,
      user: c.var?.user
    });
    await next();
  }
}
var roles = new Roles;
export {
  roles,
  Roles,
  AccessDeniedError
};
