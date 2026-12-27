# AGENTS.md

For CRUD pair explicit `permissions.methods` in the resource definition with
a Roles instance passed to TheAPI. Do not assign the virtual owner role.
Missing or null owner IDs grant no access. Verify both owner and non-owner
requests. A relation lookup does not run the target route's permission checks.

See the [application guide](https://github.com/the-api/the-api/blob/main/AI.md) and the sibling `the-api/AI.md` in a local checkout.

Before using this guide, the consuming application must have:

- Node.js 18+ or Bun 1+.
- `the-api` installed in the application that will expose the API.
- `the-api-roles` installed as the reusable authorization module.
- PostgreSQL running and reachable from the application.
- Database tables created before the API starts. The examples below use `users`, `posts`, `comments`, and `projects`.

Install the packages:

```bash
bun add the-api the-api-roles pg

npm install the-api the-api-roles pg
```

Create the example tables:

```sql
CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  roles TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "timeCreated" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE posts (
  id SERIAL PRIMARY KEY,
  "userId" INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  body TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  deleted BOOLEAN NOT NULL DEFAULT false,
  "timeCreated" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "timeUpdated" TIMESTAMPTZ
);

CREATE TABLE comments (
  id SERIAL PRIMARY KEY,
  "postId" INTEGER NOT NULL REFERENCES posts(id),
  "userId" INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  "timeCreated" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE projects (
  id SERIAL PRIMARY KEY,
  "ownerId" INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'private',
  "timeCreated" TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

Seed a few users for the request and response examples:

```sql
INSERT INTO users (email, roles) VALUES
  ('guest-reader@example.com', ARRAY['guest']),
  ('writer@example.com', ARRAY['registered']),
  ('editor@example.com', ARRAY['editor']),
  ('admin@example.com', ARRAY['admin']);

INSERT INTO posts ("userId", title, body, status) VALUES
  (2, 'First post', 'Owned by writer', 'published'),
  (3, 'Editorial notes', 'Owned by editor', 'draft');

INSERT INTO comments ("postId", "userId", body) VALUES
  (1, 2, 'First comment');

INSERT INTO projects ("ownerId", name, visibility) VALUES
  (2, 'Private launch', 'private');
```

## Purpose

`the-api-roles` is a small authorization module for APIs built with `the-api`.
It centralizes role definitions, resolves role inheritance, supports wildcard
permissions, performs owner checks for record-level access, and exposes
middleware helpers for route protection.

Use this file when building APIs for different applications that import
`the-api-roles` as a module. Keep application-specific roles close to the app,
but keep the permission model consistent across apps.

## Mental Model

- A role is a named set of permissions, for example `guest`, `registered`,
  `editor`, `admin`, or `root`.
- A permission is a string, for example `posts.get`, `posts.post`,
  `posts.patch`, `posts.delete`, or `admin.stats`.
- A user has `roles: string[]` and usually `userId`.
- A route or operation asks for one or more permissions.
- Access is granted when any user role has the exact permission, a matching
  wildcard permission, or the `owner` role grants the permission for an object
  owned by that user.
- The `owner` role is virtual. It should be defined in role definitions, but it
  does not need to appear in `user.roles`. If it appears there, it is ignored for
  normal role permission checks.

## Environment

A minimal application `.env` usually looks like this:

```env
PORT=7788
JWT_SECRET=change-me
JWT_EXPIRES_IN=1h

DB_HOST=localhost
DB_PORT=5432
DB_USER=postgres
DB_PASSWORD=postgres
DB_DATABASE=postgres
```

Use the same database connection that the consuming `the-api` app already uses.
When an owner check needs to load a row by ID, `the-api-roles` expects a
Knex-like function at `c.var.db`.

## Recommended File Layout

```text
src/
  index.ts
  roles.ts
  routings/
    posts.ts
    comments.ts
    admin.ts
```

`roles.ts` should export one configured `Roles` instance. Import that instance
where routes are registered and also pass it to `new TheAPI({ roles })`.

## Role Module

```ts
// src/roles.ts
import Roles from 'the-api-roles';

const roles = new Roles({
  root: ['*'],

  guest: ['posts.get'],

  registered: [
    '_.guest',
    'posts.post',
    'comments.post',
    'profile.get',
    'profile.patch',
  ],

  editor: [
    '_.registered',
    'posts.patch',
    'comments.delete',
  ],

  admin: [
    '_.editor',
    'users.*',
    'posts.*',
    'comments.*',
    'admin.stats',
  ],

  owner: [
    'posts.patch',
    'posts.delete',
    'comments.patch',
    'comments.delete',
    'projects.get',
    'projects.patch',
  ],
});

export default roles;
```

## Complete Minimal API

```ts
// src/index.ts
import { Routings, TheAPI, middlewares } from 'the-api';
import roles from './roles.js';

const router = new Routings();

router.crud({
  table: 'posts',
  permissions: {
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
  },
});

router.crud({
  table: 'comments',
  permissions: {
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
  },
});

router.get('/admin/stats', roles.checkPermissionMiddleware('admin.stats'));

const theAPI = new TheAPI({
  roles,
  routings: [middlewares.common, router],
});

await theAPI.up();
```

For CRUD routes, `the-api` commonly uses permission names based on the table and
HTTP method:

- `posts.get`
- `posts.post`
- `posts.patch`
- `posts.delete`

For custom routes, choose clear domain permissions such as `admin.stats`,
`billing.refund`, or `reports.export`.

## Permission Naming

Use one convention per application. The recommended convention is:

```text
<resource>.<action>
```

Examples:

- `posts.get`
- `posts.post`
- `posts.patch`
- `posts.delete`
- `comments.post`
- `users.get`
- `users.patch`
- `admin.stats`
- `reports.export`

When protecting CRUD generated by `the-api`, prefer method-based actions:
`get`, `post`, `patch`, and `delete`. When protecting custom workflows, use
business actions such as `publish`, `archive`, `invite`, or `refund`.

## Role Inheritance

Use `_.roleName` to inherit permissions from another role:

```ts
const roles = new Roles({
  guest: ['posts.get'],
  registered: ['_.guest', 'posts.post'],
  editor: ['_.registered', 'posts.patch'],
  admin: ['_.editor', 'users.*'],
});
```

Resolved result:

- `registered` has `posts.get` and `posts.post`.
- `editor` has all `registered` permissions plus `posts.patch`.
- `admin` has all `editor` permissions plus `users.*`.

Circular inheritance is rejected. This throws:

```ts
new Roles({
  a: ['_.b'],
  b: ['_.a'],
});
```

Error:

```text
CYCLIC_ROLE_INHERITANCE: a
```

## Wildcard Permissions

Supported wildcard forms:

- `*` grants every permission.
- `<resource>.*` grants permissions in that top-level resource namespace.

Examples:

```ts
const roles = new Roles({
  root: ['*'],
  admin: ['posts.*', 'users.*'],
});
```

`posts.*` grants `posts.get`, `posts.post`, `posts.patch`, `posts.delete`, and
also longer keys such as `posts.comments.delete`, because the lookup checks the
top-level namespace before the first dot.

## Owner Access

Owner access is record-level authorization. It is granted only when all of these
are true:

- The requested permission is present in the `owner` role.
- The current user has `user.userId`.
- The object being checked has an owner field.
- `user.userId` equals the object's owner field.

Default owner field:

```text
userId
```

Example:

```ts
await roles.checkPermission('posts.delete', {
  user: { userId: 2, roles: ['registered'] },
  objectToCheck: { id: 1, userId: 2 },
});
```

That succeeds if `owner` contains `posts.delete`.

For a custom owner field such as `ownerId`, pass `objectToCheckUserKey`:

```ts
await roles.checkPermission('projects.patch', {
  user: { userId: 2, roles: ['registered'] },
  objectToCheck: { id: 1, ownerId: 2 },
  objectToCheckUserKey: 'ownerId',
});
```

When using `checkPermissionMiddleware(permission, tableName, idParamName)`, the
owner field is `userId`. Use `checkPermission()` manually when the owner field is
different, or configure the consuming `the-api` CRUD layer with its owner field
option when using generated CRUD.

## Loading The Object For Owner Checks

Pass an object directly:

```ts
await roles.checkPermission('posts.patch', {
  user: c.var.user,
  objectToCheck: { id: 1, userId: c.var.user.userId },
});
```

Pass a promise:

```ts
await roles.checkPermission('posts.patch', {
  user: c.var.user,
  objectToCheck: c.var.db('posts').where({ id: c.req.param('id') }).first(),
});
```

Let `the-api-roles` load it through `c.var.db`:

```ts
await roles.checkPermission('posts.patch', {
  c,
  tableName: 'posts',
  idParamName: 'id',
});
```

The loader calls:

```ts
c.var.db(tableName).where({ id }).first();
```

where `id` comes from `c.req.param(idParamName)`. If `idParamName` is omitted,
it defaults to `id`.

## Manual Route Protection

Use manual checks when the route has custom behavior, custom owner fields, or
needs to load an object before continuing:

```ts
router.patch('/projects/:id', async (c, next) => {
  const project = await c.var.db('projects').where({ id: c.req.param('id') }).first();

  await roles.checkPermission('projects.patch', {
    c,
    objectToCheck: project,
    objectToCheckUserKey: 'ownerId',
  });

  c.set('objectToCheck', project);
  await next();
});
```

## Middleware Route Protection

For simple routes, use the middleware factory:

```ts
router.delete(
  '/posts/:id',
  roles.checkPermissionMiddleware('posts.delete', 'posts'),
);

router.patch(
  '/posts/:postId',
  roles.checkPermissionMiddleware('posts.patch', 'posts', 'postId'),
);
```

Arguments:

- `permission`: required permission.
- `tableName`: optional table used to load the target object for owner access.
- `idParamName`: optional route parameter name. Defaults to `id`.

If `tableName` is omitted, only role permissions and wildcard permissions are
checked. Owner access cannot work unless an object is supplied or loaded.

## Route Permission Mapping

`roles.addRoutePermissions()` maps route keys to permissions for
`roles.rolesMiddleware()`:

```ts
roles.addRoutePermissions({
  'GET /posts': ['posts.get'],
  'POST /posts': ['posts.post'],
  'PATCH /posts/:id': ['posts.patch'],
  'DELETE /posts/:id': ['posts.delete'],
});
```

Then register `roles.rolesMiddleware` in the route chain where appropriate.

Important behavior:

- The route key format is `METHOD /path`.
- Matched wildcard route `/*` is ignored.
- If a matched route has no permission mapping, no permission is required by
  this middleware and access is allowed.
- If several matched routes provide permissions, all defined permissions are
  flattened and checked as alternatives.

## Public Routes

A route is public when no permission is required. You can make routes public in
two common ways:

- Do not attach permission middleware and do not add a route permission mapping.
- Attach a permission such as `posts.get` and give that permission to `guest`.

Prefer the second option when you want public access to be explicit and visible
in the role model.

## Auth And User Shape

`the-api-roles` does not verify JWTs by itself. It reads a user object supplied
by the consuming app or by `the-api` middleware.

Expected shape:

```ts
type User = {
  userId?: string | number;
  roles?: string[];
  [key: string]: unknown;
};
```

Typical `c.var.user`:

```json
{
  "userId": 2,
  "email": "writer@example.com",
  "roles": ["registered"]
}
```

Unauthenticated users should be represented consistently by the consuming app.
If guests can access protected public routes, ensure they have `roles: ['guest']`
or avoid requiring a permission for that route.

## Error Handling

The module throws regular `Error` objects.

| Error | Meaning | Usual fix |
| --- | --- | --- |
| `ACCESS_DENIED` | User does not have the required permission and owner access did not match. | Add the permission to the right role, pass the correct user, or pass the object for owner checks. |
| `DB_NOT_AVAILABLE` | `tableName` was provided, but `c.var.db` is not a function. | Register database middleware before the role check or pass `objectToCheck` directly. |
| `CYCLIC_ROLE_INHERITANCE` | Roles inherit from each other in a loop. | Remove the cycle from `_.roleName` references. |

`the-api` can wrap thrown errors into its normal response envelope. A denied
request commonly becomes a 403-style API error.

## Request And Response Examples

The exact response envelope is produced by the consuming `the-api` application.
These examples show the typical behavior.

Guest reads posts:

```bash
curl http://localhost:7788/posts
```

```json
{
  "result": [
    {
      "id": 1,
      "userId": 2,
      "title": "First post",
      "status": "published"
    }
  ],
  "error": false
}
```

Guest tries to create a post:

```bash
curl -X POST http://localhost:7788/posts \
  -H "Content-Type: application/json" \
  -d '{"title":"Guest draft"}'
```

```json
{
  "result": {
    "name": "ACCESS_DENIED",
    "error": true
  },
  "error": true
}
```

Registered user creates a post:

```bash
curl -X POST http://localhost:7788/posts \
  -H "Authorization: Bearer WRITER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"New article","body":"Draft text"}'
```

```json
{
  "result": {
    "id": 3,
    "userId": 2,
    "title": "New article",
    "body": "Draft text",
    "status": "draft"
  },
  "error": false
}
```

Owner updates their own post:

```bash
curl -X PATCH http://localhost:7788/posts/1 \
  -H "Authorization: Bearer WRITER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"Updated title"}'
```

```json
{
  "result": {
    "id": 1,
    "userId": 2,
    "title": "Updated title"
  },
  "error": false
}
```

Registered user tries to delete another user's post:

```bash
curl -X DELETE http://localhost:7788/posts/2 \
  -H "Authorization: Bearer WRITER_TOKEN"
```

```json
{
  "result": {
    "name": "ACCESS_DENIED",
    "error": true
  },
  "error": true
}
```

Admin deletes any post because `admin` has `posts.*`:

```bash
curl -X DELETE http://localhost:7788/posts/2 \
  -H "Authorization: Bearer ADMIN_TOKEN"
```

```json
{
  "result": {
    "id": 2,
    "deleted": true
  },
  "error": false
}
```

## API Reference

### `new Roles(roleDefinitions?)`

Creates a new roles instance and immediately calls `init()`.

```ts
const roles = new Roles({
  guest: ['posts.get'],
  admin: ['posts.*'],
});
```

Input:

```ts
Record<string, string[]>
```

### `roles.init(roleDefinitions?)`

Rebuilds role definitions and resolves inheritance into
`rolePermissionMapping`.

Returns:

```ts
Record<string, Record<string, true>>
```

Use it when replacing all role definitions.

### `roles.append(newRoles)`

Adds permissions to existing roles or creates new roles, then rebuilds the
mapping.

```ts
roles.append({
  admin: ['reports.*'],
  analyst: ['reports.get', 'reports.export'],
});
```

Returns the same `Roles` instance.

### `roles.addRoutePermissions(routePermissions)`

Adds route-to-permission mappings for `roles.rolesMiddleware()`.

```ts
roles.addRoutePermissions({
  'GET /reports': ['reports.get'],
});
```

Existing route mappings are appended to, not replaced.

### `roles.getPermissions(rolesArray?)`

Returns a permission lookup for all provided role names.

```ts
roles.getPermissions(['registered', 'editor']);
```

Example result:

```json
{
  "posts.get": true,
  "posts.post": true,
  "posts.patch": true
}
```

If the argument is not an array, it returns `{}`.

### `roles.checkWildcardPermissions({ key, permissions })`

Checks whether a permission lookup contains:

- `*`
- the exact `key`
- the top-level wildcard for the key, for example `posts.*`

```ts
roles.checkWildcardPermissions({
  key: 'posts.delete',
  permissions: { 'posts.*': true },
});
```

Returns `true`.

### `roles.checkAccess(options)`

Low-level synchronous access check.

```ts
roles.checkAccess({
  permissions: ['posts.patch'],
  user: { userId: 2, roles: ['registered'] },
  objectToCheck: { userId: 2 },
});
```

Returns `true` or throws `ACCESS_DENIED`.

Most applications should call `checkPermission()` instead.

### `roles.loadObjectToCheck(options)`

Loads the object needed for owner checks.

```ts
await roles.loadObjectToCheck({
  c,
  tableName: 'posts',
  idParamName: 'id',
});
```

Returns the supplied `objectToCheck`, the resolved promise, a database row, or
`undefined`.

### `roles.checkPermission(permission, options?)`

Main manual check.

```ts
await roles.checkPermission('posts.delete', {
  c,
  tableName: 'posts',
  idParamName: 'id',
});
```

Options:

| Option | Meaning |
| --- | --- |
| `c` | Request context. Used to read `c.var.user`, `c.var.db`, and route params. |
| `user` | Explicit user. Overrides `c.var.user`. |
| `tableName` | Table used to load the target row for owner checks. |
| `idParamName` | Route parameter used as `id`. Defaults to `id`. |
| `objectToCheck` | Object or promise used for owner checks. |
| `objectToCheckUserKey` | Owner field in the object. Defaults to `userId`. |

Returns `true` or throws.

### `roles.checkPermissionMiddleware(permission, tableName?, idParamName?)`

Creates middleware that checks permission before calling `next()`.

```ts
router.delete('/posts/:id', roles.checkPermissionMiddleware('posts.delete', 'posts'));
```

### `roles.rolesMiddleware(c, next)`

Checks permissions based on `roles.routePermissions` and the current matched
routes from the context.

This is useful when route permissions are registered centrally with
`addRoutePermissions()`.

## Type Reference

```ts
type RolePermissions = Record<string, string[]>;
type RolePermissionMapping = Record<string, Record<string, true>>;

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
```

## Patterns For Different Applications

For a content app:

```ts
const roles = new Roles({
  guest: ['posts.get'],
  author: ['_.guest', 'posts.post'],
  editor: ['_.author', 'posts.patch', 'posts.publish'],
  admin: ['_.editor', 'posts.*', 'users.*'],
  owner: ['posts.patch', 'posts.delete'],
});
```

For a marketplace:

```ts
const roles = new Roles({
  guest: ['products.get'],
  seller: ['_.guest', 'products.post', 'orders.get'],
  support: ['_.guest', 'orders.*', 'users.get'],
  admin: ['*'],
  owner: ['products.patch', 'products.delete', 'orders.get'],
});
```

For an internal dashboard:

```ts
const roles = new Roles({
  analyst: ['reports.get', 'reports.export'],
  manager: ['_.analyst', 'users.get', 'teams.get'],
  admin: ['*'],
  owner: ['profile.get', 'profile.patch'],
});
```

## Testing

Test role behavior directly:

```ts
import { describe, expect, it } from 'bun:test';
import Roles from 'the-api-roles';

describe('roles', () => {
  it('allows owner updates', async () => {
    const roles = new Roles({
      owner: ['posts.patch'],
    });

    await expect(
      roles.checkPermission('posts.patch', {
        user: { userId: 2, roles: ['registered'] },
        objectToCheck: { userId: 2 },
      }),
    ).resolves.toBe(true);
  });
});
```

Test denied access:

```ts
await expect(
  roles.checkPermission('posts.delete', {
    user: { userId: 2, roles: ['registered'] },
    objectToCheck: { userId: 3 },
  }),
).rejects.toThrow('ACCESS_DENIED');
```

Test DB loading:

```ts
const first = async () => ({ userId: 2 });
const db = () => ({
  where: () => ({ first }),
});

await roles.checkPermission('posts.patch', {
  c: {
    req: { param: () => '1' },
    var: { user: { userId: 2 }, db },
  },
  tableName: 'posts',
});
```

## Best Practices

- Define role permissions once in `roles.ts`.
- Use `_.roleName` to avoid repeating lower-level permissions.
- Keep permission names stable; clients, docs, tests, and route definitions may
  depend on them.
- Prefer explicit `guest` permissions for public-but-protected resources.
- Keep `owner` permissions narrow. Do not put `*` in `owner`.
- Use `root: ['*']` only for trusted system administrators.
- Pass `tableName` or `objectToCheck` whenever owner access should work.
- Keep owner field names consistent. Prefer `userId` unless the domain needs a
  different name.
- Add tests for every role that can mutate or delete data.
- Treat missing route permission mappings as public access and audit them.

## Troubleshooting

Access is allowed when it should be denied:

- The route may not require any permission.
- `addRoutePermissions()` may not include the exact `METHOD /path` key.
- The user may have `*` or `<resource>.*`.
- The route may be protected by CRUD permissions in one path but not by manual
  middleware in another path.

Owner access does not work:

- `owner` may not include the required permission.
- `objectToCheck` may be missing.
- `tableName` may be missing.
- `c.var.db` may not exist.
- The route param name may not be `id`; pass `idParamName`.
- The owner field may be `ownerId` instead of `userId`; pass
  `objectToCheckUserKey` in a manual check.

Guests are denied:

- The required permission may not be in `guest`.
- The consuming app may not be setting `roles: ['guest']` for unauthenticated
  requests.
- The route may be better left without a required permission if it is truly
  public.

Admin is denied:

- Check whether the admin role has `*`, the exact permission, or the right
  top-level wildcard.
- Check whether the requested permission is named differently from the role
  permission, for example `posts.update` vs `posts.patch`.

`DB_NOT_AVAILABLE` appears:

- You passed `tableName`, so the module tried to call `c.var.db`.
- Register database middleware before the authorization middleware, or pass
  `objectToCheck` directly.

`CYCLIC_ROLE_INHERITANCE` appears:

- A role inherits from itself directly or indirectly.
- Break the cycle and keep inheritance flowing from broad/simple roles to
  narrower/more powerful roles.

## FAQ

### How do I let guests read posts but prevent them from creating posts?

Request:

```text
Build an API where anyone can list posts, but only registered users can create posts.
```

Answer:

```ts
const roles = new Roles({
  guest: ['posts.get'],
  registered: ['_.guest', 'posts.post'],
  owner: ['posts.patch', 'posts.delete'],
});

router.crud({
  table: 'posts',
  permissions: {
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
  },
});
```

Expected behavior:

```bash
curl http://localhost:7788/posts
```

returns `error: false`.

```bash
curl -X POST http://localhost:7788/posts -d '{"title":"Hello"}'
```

returns `ACCESS_DENIED` unless the user has `registered`.

### How do I allow owners and admins to update a post?

Request:

```text
Allow a post owner or admin to PATCH /posts/:id.
```

Answer:

```ts
const roles = new Roles({
  registered: ['posts.get'],
  admin: ['posts.*'],
  owner: ['posts.patch'],
});

router.patch(
  '/posts/:id',
  roles.checkPermissionMiddleware('posts.patch', 'posts'),
);
```

The middleware loads `posts` by `id`, compares `user.userId` with
`post.userId`, and grants access when they match. Admin also passes because
`posts.*` covers `posts.patch`.

### How do I use a custom owner field?

Request:

```text
My projects table uses ownerId instead of userId.
```

Answer:

```ts
router.patch('/projects/:id', async (c, next) => {
  const project = await c.var.db('projects').where({ id: c.req.param('id') }).first();

  await roles.checkPermission('projects.patch', {
    c,
    objectToCheck: project,
    objectToCheckUserKey: 'ownerId',
  });

  await next();
});
```

### How do I add app-specific roles from another module?

Request:

```text
The base app has registered/admin, but this application needs moderator.
```

Answer:

```ts
roles.append({
  moderator: ['_.registered', 'comments.delete', 'posts.patch'],
});
```

`append()` preserves existing roles and rebuilds inherited permissions.

### How do I make one admin route protected?

Request:

```text
Protect GET /admin/stats.
```

Answer:

```ts
roles.append({
  admin: ['admin.stats'],
});

router.get('/admin/stats', roles.checkPermissionMiddleware('admin.stats'));
```

Only users whose resolved permissions include `admin.stats`, `admin.*`, or `*`
can pass.

### How do I make a route public?

Request:

```text
Make GET /status public.
```

Answer:

```ts
router.get('/status', async (c) => {
  c.set('result', { ok: 1 });
});
```

Do not attach role middleware. If you use route mappings, do not add a
permission for `GET /status`.

### How do I make public access explicit in roles?

Request:

```text
I want public routes visible in the role definition.
```

Answer:

```ts
const roles = new Roles({
  guest: ['status.get', 'posts.get'],
});

router.get('/status', roles.checkPermissionMiddleware('status.get'));
```

Ensure unauthenticated requests receive `roles: ['guest']` from the consuming
application.

### How do I debug a denied request?

Request:

```text
PATCH /posts/1 returns ACCESS_DENIED for the owner.
```

Answer:

Check these values:

```ts
console.log({
  required: 'posts.patch',
  user: c.var.user,
  object: await c.var.db('posts').where({ id: c.req.param('id') }).first(),
  ownerPermissions: roles.rolePermissionMapping.owner,
});
```

The user needs `userId`, the object needs `userId`, both values must be equal,
and `owner` must include `posts.patch`.

### Can I put `owner` in `user.roles`?

Request:

```text
Can the token contain roles: ['owner']?
```

Answer:

Do not rely on that. The module filters `owner` out of `user.roles` during
normal role checks. Owner access is granted only through the object ownership
comparison.

### What happens if permissions are empty?

Request:

```text
What does checkAccess do with no required permissions?
```

Answer:

It returns `true`. An empty permission list means the operation is public from
this module's point of view.

### What is the difference between `checkPermissionMiddleware` and `rolesMiddleware`?

Request:

```text
Which middleware should I use?
```

Answer:

Use `checkPermissionMiddleware(permission, tableName, idParamName)` for a single
route with a known permission.

Use `addRoutePermissions()` plus `rolesMiddleware()` when you want to maintain a
central map of `METHOD /path` permissions and let the middleware infer required
permissions from matched routes.

### Does this module create database tables?

Request:

```text
Will the roles module create my users/posts tables?
```

Answer:

No. Create tables with migrations or SQL before the API starts. This module only
checks permissions and optionally loads an existing row for owner checks.

### Does this module authenticate users?

Request:

```text
Does the-api-roles verify JWT tokens?
```

Answer:

No. Authentication belongs to the consuming app or `the-api` middleware.
`the-api-roles` only consumes the resolved user object.

### Which permissions should I use for CRUD?

Request:

```text
I am using router.crud({ table: 'posts' }). What permission names should roles contain?
```

Answer:

Use method-based permissions:

```ts
const roles = new Roles({
  guest: ['posts.get'],
  registered: ['_.guest', 'posts.post'],
  editor: ['_.registered', 'posts.patch'],
  admin: ['posts.*'],
  owner: ['posts.patch', 'posts.delete'],
});
```

### How do I protect nested resources?

Request:

```text
Protect DELETE /posts/:postId/comments/:id.
```

Answer:

If deleting a comment should depend on comment ownership:

```ts
router.delete(
  '/posts/:postId/comments/:id',
  roles.checkPermissionMiddleware('comments.delete', 'comments', 'id'),
);
```

If deleting a comment should depend on post ownership:

```ts
router.delete('/posts/:postId/comments/:id', async (c, next) => {
  await roles.checkPermission('comments.delete', {
    c,
    tableName: 'posts',
    idParamName: 'postId',
  });

  await next();
});
```

### How do I prevent accidental public routes?

Request:

```text
I want every API route to require explicit authorization.
```

Answer:

Create a test or startup audit that compares registered routes with
`roles.routePermissions` or with route-level middleware usage. Remember:
`rolesMiddleware()` allows access when no permission is found for the matched
route.

### How do I share a base role model across applications?

Request:

```text
Several apps need the same guest/registered/admin roles, but each app has extra permissions.
```

Answer:

Export a function from a shared package:

```ts
import Roles, { type RolePermissions } from 'the-api-roles';

export function createBaseRoles(extra: RolePermissions = {}) {
  return new Roles({
    guest: ['status.get'],
    registered: ['_.guest', 'profile.get', 'profile.patch'],
    admin: ['_.registered', 'users.*'],
    owner: ['profile.get', 'profile.patch'],
  }).append(extra);
}
```

Then in each app:

```ts
export const roles = createBaseRoles({
  editor: ['posts.patch', 'comments.delete'],
  admin: ['posts.*'],
});
```

## Final Checklist For Agents

When adding `the-api-roles` to an application:

1. Confirm Node.js or Bun is available.
2. Install `the-api`, `the-api-roles`, and the database driver.
3. Confirm PostgreSQL is running.
4. Create or migrate the tables before startup.
5. Define `roles.ts`.
6. Pass the roles instance to `new TheAPI({ roles })`.
7. Protect CRUD routes with method-based permissions.
8. Protect custom routes with `checkPermissionMiddleware()` or
   `checkPermission()`.
9. Pass `tableName`, `idParamName`, or `objectToCheck` for owner checks.
10. Add tests for guest, registered, owner, admin, and denied access.
