import { json } from '../server/_utils.mjs';
import erReports from '../server/er-reports/index.mjs';

import aoiCodesById from '../server/aoi-codes/[id].mjs';
import aoiCodesIndex from '../server/aoi-codes/index.mjs';
import aoiTemplateLibraryById from '../server/aoi-template-library/[id].mjs';
import aoiTemplateLibraryIndex from '../server/aoi-template-library/index.mjs';
import machineIssuesById from '../server/aoi-machine-issues/[id].mjs';
import machineIssuesIndex from '../server/aoi-machine-issues/index.mjs';
import authLogin from '../server/auth/login.mjs';
import authLogout from '../server/auth/logout.mjs';
import authStatus from '../server/auth/status.mjs';
import changeRecordsById from '../server/change-records/[id].mjs';
import changeRecordsIndex from '../server/change-records/index.mjs';
import checklistsById from '../server/checklists/[id].mjs';
import checklistsIndex from '../server/checklists/index.mjs';
import fileById from '../server/files/[id].mjs';
import fileUrlById from '../server/files/[id]/url.mjs';
import filePresignUpload from '../server/files/presign-upload.mjs';
import fileUpload from '../server/files/upload.mjs';
import materialDeliveryFileIndex from '../server/material-delivery-files/index.mjs';
import materialDeliveryFileUrl from '../server/material-delivery-files/url.mjs';
import materialDeliveryFileUpload from '../server/material-delivery-files/upload.mjs';
import misjudgmentsById from '../server/misjudgments/[id].mjs';
import misjudgmentsDashboard from '../server/misjudgments/dashboard.mjs';
import misjudgmentsExport from '../server/misjudgments/export.mjs';
import misjudgmentsHistory from '../server/misjudgments/history.mjs';
import misjudgmentsIndex from '../server/misjudgments/index.mjs';
import productionPlanAdjustments from '../server/production-plan/adjustments.mjs';
import productionPlanImports from '../server/production-plan/imports.mjs';
import productionPlanModels from '../server/production-plan/models.mjs';
import productionPlanRows from '../server/production-plan/rows.mjs';
import productionPlanTemplateCoverage from '../server/production-plan/template-coverage.mjs';
import storageUsage from '../server/system/storage-usage.mjs';
import templateRecordsById from '../server/template-records/[id].mjs';
import templateRecordsIndex from '../server/template-records/index.mjs';

const routes = [
  [/^\/api\/er-reports\/?$/, erReports],
  [/^\/api\/auth\/login\/?$/, authLogin],
  [/^\/api\/auth\/status\/?$/, authStatus],
  [/^\/api\/auth\/logout\/?$/, authLogout],
  [/^\/api\/aoi-codes\/[^/]+\/?$/, aoiCodesById],
  [/^\/api\/aoi-codes\/?$/, aoiCodesIndex],
  [/^\/api\/aoi-template-library\/[^/]+\/?$/, aoiTemplateLibraryById],
  [/^\/api\/aoi-template-library\/?$/, aoiTemplateLibraryIndex],
  [/^\/api\/misjudgments\/dashboard\/?$/, misjudgmentsDashboard],
  [/^\/api\/misjudgments\/history\/?$/, misjudgmentsHistory],
  [/^\/api\/misjudgments\/export\/?$/, misjudgmentsExport],
  [/^\/api\/misjudgments\/[^/]+\/?$/, misjudgmentsById],
  [/^\/api\/misjudgments\/?$/, misjudgmentsIndex],
  [/^\/api\/production-plan\/adjustments\/?$/, productionPlanAdjustments],
  [/^\/api\/production-plan\/imports\/?$/, productionPlanImports],
  [/^\/api\/production-plan\/models\/?$/, productionPlanModels],
  [/^\/api\/production-plan\/rows\/?$/, productionPlanRows],
  [/^\/api\/production-plan\/template-coverage\/?$/, productionPlanTemplateCoverage],
  [/^\/api\/system\/storage-usage\/?$/, storageUsage],
  [/^\/api\/aoi-machine-issues\/[^/]+\/?$/, machineIssuesById],
  [/^\/api\/aoi-machine-issues\/?$/, machineIssuesIndex],
  [/^\/api\/template-records\/[^/]+\/?$/, templateRecordsById],
  [/^\/api\/template-records\/?$/, templateRecordsIndex],
  [/^\/api\/change-records\/[^/]+\/?$/, changeRecordsById],
  [/^\/api\/change-records\/?$/, changeRecordsIndex],
  [/^\/api\/files\/upload\/?$/, fileUpload],
  [/^\/api\/files\/presign-upload\/?$/, filePresignUpload],
  [/^\/api\/files\/[^/]+\/url\/?$/, fileUrlById],
  [/^\/api\/files\/[^/]+\/?$/, fileById],
  [/^\/api\/material-delivery-files\/upload\/?$/, materialDeliveryFileUpload],
  [/^\/api\/material-delivery-files\/url\/?$/, materialDeliveryFileUrl],
  [/^\/api\/material-delivery-files\/?$/, materialDeliveryFileIndex],
  [/^\/api\/checklists\/[^/]+\/?$/, checklistsById],
  [/^\/api\/checklists\/?$/, checklistsIndex]
];

export default function handler(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const routePath = url.searchParams.get('path');
  const pathname = routePath ? `/api/${routePath.replace(/^\/+/, '')}` : url.pathname;
  if (routePath) {
    url.searchParams.delete('path');
    req.url = `${pathname}${url.search}`;
  }
  const match = routes.find(([regex]) => regex.test(pathname));
  if (!match) return json(res, 404, { ok: false, message: 'API route not found' });
  return match[1](req, res);
}
