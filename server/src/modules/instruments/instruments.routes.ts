import { Router, Request, Response } from 'express';
import { validate, requireUuid } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requireRole } from '../../middleware/rbac.js';
import { apiCache } from '../../middleware/api-cache.js';
import { cache } from '../../lib/cache.js';
import { createInstrumentSchema, updateInstrumentSchema, listInstrumentsSchema } from './instruments.schema.js';
import { InstrumentsService } from './instruments.service.js';
import { ActivityLogsService } from '../activity-logs/activity-logs.service.js';

const router = Router();

router.use(authenticate);

// Every signed-in user (employee, HR, director) can read the instruments list.
router.get('/', apiCache({ ttl: 60_000 }), validate(listInstrumentsSchema, 'query'), async (req: Request, res: Response, next) => {
  try {
    const result = await InstrumentsService.list(req.query as any);
    res.json(result);
  } catch (err) { next(err); }
});

// Only HR/director can add, edit or remove instruments.
router.use(requireRole('director', 'hr'));

router.post('/', validate(createInstrumentSchema), async (req: Request, res: Response, next) => {
  try {
    const instrument = await InstrumentsService.create(req.user!.sub, req.body);
    cache.delContaining('/api/v1/instruments');
    try { await ActivityLogsService.createDiff(req.user!.sub, 'create_instrument', 'instrument', instrument.id, `Added instrument ${instrument.title}`); } catch (e) { console.error('[ActivityLogs] Failed:', e); }
    res.status(201).json(instrument);
  } catch (err) { next(err); }
});

router.patch('/:id', requireUuid('id'), validate(updateInstrumentSchema), async (req: Request, res: Response, next) => {
  try {
    const instrument = await InstrumentsService.update(req.params.id!, req.body);
    cache.delContaining('/api/v1/instruments');
    try { await ActivityLogsService.createDiff(req.user!.sub, 'update_instrument', 'instrument', req.params.id!, `Updated instrument ${instrument.title}`); } catch (e) { console.error('[ActivityLogs] Failed:', e); }
    res.json(instrument);
  } catch (err) { next(err); }
});

router.delete('/:id', requireUuid('id'), async (req: Request, res: Response, next) => {
  try {
    const result = await InstrumentsService.delete(req.params.id!);
    cache.delContaining('/api/v1/instruments');
    try { await ActivityLogsService.createDiff(req.user!.sub, 'delete_instrument', 'instrument', req.params.id!, 'Deleted instrument'); } catch (e) { console.error('[ActivityLogs] Failed:', e); }
    res.json(result);
  } catch (err) { next(err); }
});

export default router;
