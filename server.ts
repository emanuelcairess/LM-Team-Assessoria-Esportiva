import 'dotenv/config';
import { createExpressApp, startServer } from './server/app';
import { adminAuth, adminDb, demoStore, IS_TEST } from './server/lib/firebaseAdmin';
import { mapRoleTypeToSystemRole } from './server/lib/helpers';

export type {
  SystemRole,
  AuthenticatedUser,
  AuthenticatedRequest,
  ServerDependencies
} from './server/types';

export {
  adminDb,
  adminAuth,
  demoStore,
  mapRoleTypeToSystemRole,
  createExpressApp,
  startServer
};

if (!IS_TEST) {
  startServer().catch((err) => {
    console.error('Fatal Server Start Error:', err);
    process.exit(1);
  });
}
