import { Router, type Response } from 'express';
import {
  courseReportQuerySchema,
  reportQuerySchema,
  type CompletionReport,
  type CourseReport,
  type EnrollmentsReport,
  type RefundsReport,
  type RevenueReport,
  type StudentActivityReport,
} from '@avp/shared';
import { authOf } from '../../middleware/auth-guards.js';
import { requestMeta } from '../../utils/request-meta.js';
import type { ReportsService } from './reports.service.js';

// /admin/reports (docs/API.md §8). JSON reports and their `.csv` variants (same query).

function csvHeaders(res: Response, name: string): void {
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}-${stamp}.csv"`);
}

export function createAdminReportsRouter(reports: ReportsService): Router {
  const router = Router();

  router.get('/revenue', async (req, res) => {
    const body: { data: RevenueReport } = {
      data: await reports.revenue(reportQuerySchema.parse(req.query)),
    };
    res.json(body);
  });
  router.get('/enrollments', async (req, res) => {
    const body: { data: EnrollmentsReport } = {
      data: await reports.enrollments(reportQuerySchema.parse(req.query)),
    };
    res.json(body);
  });
  router.get('/students/activity', async (req, res) => {
    const body: { data: StudentActivityReport } = {
      data: await reports.studentActivity(reportQuerySchema.parse(req.query)),
    };
    res.json(body);
  });
  router.get('/refunds', async (req, res) => {
    const body: { data: RefundsReport } = {
      data: await reports.refunds(reportQuerySchema.parse(req.query)),
    };
    res.json(body);
  });
  router.get('/courses', async (req, res) => {
    const body: CourseReport = await reports.courses(courseReportQuerySchema.parse(req.query));
    res.json(body);
  });
  router.get('/completion', async (req, res) => {
    const body: CompletionReport = await reports.completion(
      courseReportQuerySchema.parse(req.query),
    );
    res.json(body);
  });

  const timeSeries = [
    ['/revenue.csv', 'revenue', 'revenue'],
    ['/enrollments.csv', 'enrollments', 'enrollments'],
    ['/students/activity.csv', 'students-activity', 'student-activity'],
    ['/refunds.csv', 'refunds', 'refunds'],
  ] as const;
  for (const [path, report, filename] of timeSeries) {
    router.get(path, async (req, res) => {
      const query = reportQuerySchema.parse(req.query);
      csvHeaders(res, filename);
      await reports.exportCsv(authOf(req), report, query, res, requestMeta(req));
      res.end();
    });
  }
  const perCourse = [
    ['/courses.csv', 'courses', 'course-report'],
    ['/completion.csv', 'completion', 'completion-report'],
  ] as const;
  for (const [path, report, filename] of perCourse) {
    router.get(path, async (req, res) => {
      const query = courseReportQuerySchema.parse(req.query);
      csvHeaders(res, filename);
      await reports.exportCsv(authOf(req), report, query, res, requestMeta(req));
      res.end();
    });
  }
  return router;
}
