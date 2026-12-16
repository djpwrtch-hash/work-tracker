import { Router, Request, Response } from 'express';
import { validate, requireUuid } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requireRole } from '../../middleware/rbac.js';
import { ActivityLogsService } from '../activity-logs/activity-logs.service.js';
import { listAppraisalSchema, createAppraisalSchema, updateAppraisalSchema, reviewAppraisalSchema } from './appraisals.schema.js';
import { AppraisalsService } from './appraisals.service.js';
import { getISTDate } from '../../lib/time.js';

const router = Router();

router.use(authenticate);

// Employee-wise summary: work plan vs progress (date-wise), attendance, leave, performance
router.get('/summary', validate(listAppraisalSchema, 'query'), async (req: Request, res: Response, next) => {
  try {
    const today = getISTDate();
    const year = (req.query as any).year ?? parseInt(today.slice(0, 4), 10);
    const month = (req.query as any).month ?? parseInt(today.slice(5, 7), 10);
    const result = await AppraisalsService.getSummary(year, month, (req.query as any).userId, req.user!.sub, req.user!.accessLevel);
    res.json(result);
  } catch (err) { next(err); }
});

router.get('/', validate(listAppraisalSchema, 'query'), async (req: Request, res: Response, next) => {
  try {
    const result = await AppraisalsService.list(req.query as any, req.user!.sub, req.user!.accessLevel);
    res.json(result);
  } catch (err) { next(err); }
});

router.get('/:id', requireUuid('id'), async (req: Request, res: Response, next) => {
  try {
    const appraisal = await AppraisalsService.getById(req.params.id!, req.user!.sub, req.user!.accessLevel);
    res.json(appraisal);
  } catch (err) { next(err); }
});

router.post('/', validate(createAppraisalSchema), async (req: Request, res: Response, next) => {
  try {
    const appraisal = await AppraisalsService.create(req.user!.sub, req.body, req.user!.accessLevel);
    try { await ActivityLogsService.createDiff(req.user!.sub, 'create_appraisal', 'appraisal_form', appraisal.id, `Created self appraisal ${appraisal.year}-${String(appraisal.month).padStart(2, '0')}`); } catch (e) { console.error('[ActivityLogs] Failed:', e); }
    res.status(201).json(appraisal);
  } catch (err) { next(err); }
});

router.patch('/:id', requireUuid('id'), validate(updateAppraisalSchema), async (req: Request, res: Response, next) => {
  try {
    const appraisal = await AppraisalsService.update(req.params.id!, req.user!.sub, req.body, req.user!.accessLevel);
    try { await ActivityLogsService.createDiff(req.user!.sub, 'update_appraisal', 'appraisal_form', req.params.id!, `Updated self appraisal ${req.params.id}: ${Object.keys(req.body?.data ?? {}).join(', ') || 'no sections'}`); } catch (e) { console.error('[ActivityLogs] Failed:', e); }
    res.json(appraisal);
  } catch (err) { next(err); }
});

router.post('/:id/submit', requireUuid('id'), async (req: Request, res: Response, next) => {
  try {
    const appraisal = await AppraisalsService.submit(req.params.id!, req.user!.sub, req.user!.accessLevel);
    try { await ActivityLogsService.createDiff(req.user!.sub, 'submit_appraisal', 'appraisal_form', req.params.id!, 'Submitted self appraisal'); } catch (e) { console.error('[ActivityLogs] Failed:', e); }
    res.json(appraisal);
  } catch (err) { next(err); }
});

router.post('/:id/review', requireRole('director', 'hr'), requireUuid('id'), validate(reviewAppraisalSchema), async (req: Request, res: Response, next) => {
  try {
    const appraisal = await AppraisalsService.review(req.params.id!, req.user!.sub, req.body);
    try { await ActivityLogsService.createDiff(req.user!.sub, 'review_appraisal', 'appraisal_form', req.params.id!, `${req.body.status} appraisal${req.body.reviewComment ? `: ${req.body.reviewComment}` : ''}`); } catch (e) { console.error('[ActivityLogs] Failed:', e); }
    res.json(appraisal);
  } catch (err) { next(err); }
});

router.delete('/:id', requireUuid('id'), async (req: Request, res: Response, next) => {
  try {
    const result = await AppraisalsService.remove(req.params.id!, req.user!.sub, req.user!.accessLevel);
    try { await ActivityLogsService.createDiff(req.user!.sub, 'delete_appraisal', 'appraisal_form', req.params.id!, 'Deleted self appraisal'); } catch (e) { console.error('[ActivityLogs] Failed:', e); }
    res.json(result);
  } catch (err) { next(err); }
});

export default router;
