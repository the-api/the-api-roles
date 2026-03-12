type RolePermissions = Record<string, string[]>;
type PermissionLookup = Record<string, true>;
type RolePermissionMapping = Record<string, PermissionLookup>;
type ContextLike = {
    req?: {
        raw?: {
            method?: string;
        };
        matchedRoutes?: Array<{
            path: string;
        }>;
        param?: (name?: string) => string | Record<string, string | undefined> | undefined;
    };
    var?: {
        user?: {
            roles?: string[];
            userId?: string | number;
            [key: string]: unknown;
        };
        db?: (tableName: string) => {
            where: (query: Record<string, unknown>) => {
                first: () => Promise<Record<string, unknown> | undefined>;
            };
        };
        [key: string]: unknown;
    };
    [key: string]: unknown;
};
type CheckPermissionOptions = {
    c?: ContextLike;
    user?: {
        roles?: string[];
        userId?: string | number;
        [key: string]: unknown;
    };
    tableName?: string;
    idParamName?: string;
    objectToCheck?: Record<string, unknown> | Promise<Record<string, unknown> | undefined> | undefined;
    objectToCheckUserKey?: string;
};
declare class AccessDeniedError extends Error {
    status: number;
    statusCode: number;
    constructor(message: string);
}
declare class Roles {
    roleDefinitions: RolePermissions;
    rolePermissionMapping: RolePermissionMapping;
    routePermissions: RolePermissions;
    constructor(roleDefinitions?: RolePermissions);
    init(roleDefinitions?: RolePermissions): RolePermissionMapping;
    extend(newRoles: RolePermissions): this;
    addRoutePermissions(routePermissions: RolePermissions): void;
    getPermissions(roles?: string[]): PermissionLookup;
    checkWildcardPermissions({ key, permissions }: {
        key: string;
        permissions: Record<string, unknown>;
    }): boolean;
    checkAccess({ permissions: rawPermissions, user, objectToCheck, objectToCheckUserKey, }: {
        permissions: Array<string | undefined> | Array<Array<string | undefined>>;
        user?: {
            roles?: string[];
            userId?: string | number;
            [key: string]: unknown;
        };
        objectToCheck?: Record<string, unknown>;
        objectToCheckUserKey?: string;
    }): boolean;
    loadObjectToCheck({ c, tableName, idParamName, objectToCheck, }: Pick<CheckPermissionOptions, 'c' | 'tableName' | 'idParamName' | 'objectToCheck'>): Promise<Record<string, unknown>>;
    checkPermission(permission: string, options?: CheckPermissionOptions): Promise<boolean>;
    checkPermissionMiddleware(permission: string, tableName?: string, idParamName?: string): (c: ContextLike, next: () => Promise<unknown>) => Promise<void>;
    rolesMiddleware(c: ContextLike, next: () => Promise<unknown>): Promise<void>;
}
declare const roles: Roles;
export { AccessDeniedError, Roles, roles };
export type { CheckPermissionOptions, ContextLike, RolePermissionMapping, RolePermissions };
//# sourceMappingURL=index.d.ts.map