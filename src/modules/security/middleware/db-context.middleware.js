"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var DbContextMiddleware_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.DbContextMiddleware = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("typeorm");
/**
 * DbContextMiddleware (DBCONN-03, P2 hardening).
 *
 * Sets the PostgreSQL session variable `app.user_id` to the
 * authenticated actor's user_id, so that RLS policies can scope
 * queries to the current user.
 *
 * Failure mode (Phase 2 / DBCONN-03):
 *   - The `SELECT set_config(...)` call is best-effort. If the DB
 *     is unreachable, the error is logged at `warn` level and the
 *     request is allowed to proceed WITHOUT the session variable.
 *   - This is acceptable because:
 *       a) RLS is defense-in-depth (per Epic 1-11 contract).
 *       b) Application-layer authorization (PatientAccessService,
 *          RolesGuard) is the primary boundary.
 *       c) The DB is required for the actual query anyway, so a
 *          later query failure will surface the same error.
 *   - If a stricter mode is required, set
 *     `DB_CONTEXT_REQUIRED=true` in env to throw on failure.
 */
let DbContextMiddleware = DbContextMiddleware_1 = class DbContextMiddleware {
    constructor(dataSource) {
        this.dataSource = dataSource;
        this.logger = new common_1.Logger(DbContextMiddleware_1.name);
        this.required = (process.env.DB_CONTEXT_REQUIRED ?? 'false') === 'true';
    }
    async use(req, _res, next) {
        const actorUserId = req.user?.user_id;
        if (actorUserId) {
            try {
                await this.dataSource.query(`SELECT set_config('app.user_id', $1, true)`, [actorUserId]);
            }
            catch (err) {
                const msg = err.message;
                if (this.required) {
                    // Strict mode: refuse to proceed without DB context.
                    this.logger.error(`DB context set_config failed (strict mode): ${msg}`);
                    next(err);
                    return;
                }
                // Default mode: log and continue. RLS will fall back to
                // session-less behaviour, but app-layer auth still applies.
                this.logger.warn(`DB context set_config failed (continuing without): ${msg}`);
            }
        }
        next();
    }
};
exports.DbContextMiddleware = DbContextMiddleware;
exports.DbContextMiddleware = DbContextMiddleware = DbContextMiddleware_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [typeorm_1.DataSource])
], DbContextMiddleware);
