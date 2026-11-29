import type { MiddlewareHandler } from 'hono';
import type { AppBindings } from '@/lib/types';

export const requireAdmin: MiddlewareHandler<AppBindings> = async (c, next) => {
  const user = c.get('user');
  if (user?.role !== 'admin') {
    // Signed-in non-admins hitting admin routes, or the scraping server's key losing its role
    if (user) c.var.log.warn('Non-admin tried an admin route', { userId: user.id });
    return c.json({ error: 'Unauthorized, Admin Only' }, 401);
  }
  return next();
};
