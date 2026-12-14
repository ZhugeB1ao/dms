// =============================================================================
// Kiem thu tai nhe DMS staging (DO-6) bang k6.
//
// Mo phong toi da 50 nguoi dung dong thoi, tang dan theo bac 10 -> 25 -> 50.
// Moi nguoi dung ao (VU) dang nhap 1 lan bang mot trong 3 role, roi lap lai cac thao tac
// chinh nhu nguoi that, co nghi 1-3 giay giua cac thao tac.
//
// Chay (tu goc repo):
//   k6 run deploy/staging/loadtest/dms-load.js
//   BASE_URL=http://127.0.0.1:8888 k6 run deploy/staging/loadtest/dms-load.js   (mac dinh)
//
// Goi thang nginx tren may (khong qua Cloudflare) de do dung may chu va khong bi Cloudflare chan.
// nginx gioi han tan suat THEO IP va lay IP that tu header CF-Connecting-IP (giong khi di qua tunnel),
// nen moi VU gui mot IP rieng: 50 VU = 50 nguoi o 50 noi, gioi han tan suat van giu nguyen nhu that.
//
// Ket qua: in ra man hinh + ghi deploy/staging/loadtest/results/summary-<thoi gian>.json
// =============================================================================
import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Trend, Rate } from 'k6/metrics';

const BASE = (__ENV.BASE_URL || 'http://127.0.0.1:8888').replace(/\/$/, '');
const API = `${BASE}/api`;

// Mat khau KHONG ghi trong repo: bat buoc truyen qua bien moi truong.
for (const name of ['DEMO_ADMIN_PASSWORD', 'DEMO_MANAGER_PASSWORD', 'DEMO_EMPLOYEE_PASSWORD']) {
  if (!__ENV[name]) throw new Error(`Thieu bien moi truong ${name}`);
}
const ACCOUNTS = [
  { username: __ENV.DEMO_EMPLOYEE_USER || 'demo_hsu', password: __ENV.DEMO_EMPLOYEE_PASSWORD, role: 'EMPLOYEE' },
  { username: 'manager', password: __ENV.DEMO_MANAGER_PASSWORD, role: 'MANAGER' },
  { username: 'admin', password: __ENV.DEMO_ADMIN_PASSWORD, role: 'ADMIN' },
];

const loginTime = new Trend('dms_login_duration', true);
const businessErrors = new Rate('dms_business_errors');

export const options = {
  scenarios: {
    nguoi_dung: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '30s', target: 10 }, // bac 1: 10 nguoi
        { duration: '1m30s', target: 10 },
        { duration: '30s', target: 25 }, // bac 2: 25 nguoi
        { duration: '1m30s', target: 25 },
        { duration: '30s', target: 50 }, // bac 3: 50 nguoi (tieu chi DO-6)
        { duration: '2m30s', target: 50 },
        { duration: '30s', target: 0 },
      ],
      gracefulRampDown: '20s',
    },
  },
  thresholds: {
    // Nguong dat/khong dat cua bao cao; vuot nguong an toan thi dung som de khong lam treo may demo.
    http_req_failed: [{ threshold: 'rate<0.01' }, { threshold: 'rate<0.05', abortOnFail: true, delayAbortEval: '30s' }],
    http_req_duration: [{ threshold: 'p(95)<1000' }, { threshold: 'p(95)<3000', abortOnFail: true, delayAbortEval: '30s' }],
    'http_req_duration{api:login}': ['p(95)<1500'],
    'http_req_duration{api:list_documents}': ['p(95)<1000'],
    'http_req_duration{api:document_detail}': ['p(95)<800'],
    'http_req_duration{api:filter_documents}': ['p(95)<1000'],
    'http_req_duration{api:search_documents}': ['p(95)<1500'],
    'http_req_duration{api:incoming_tasks}': ['p(95)<1000'],
    'http_req_duration{api:categories}': ['p(95)<500'],
    'http_req_duration{api:departments}': ['p(95)<500'],
    'http_req_duration{api:organizations}': ['p(95)<500'],
    dms_business_errors: ['rate<0.01'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

// Moi VU co token va IP rieng (bien module song theo tung VU).
let token = null;
const clientIp = () => `10.77.${Math.floor(__VU / 250)}.${(__VU % 250) + 1}`;

function headers(extra = {}) {
  const h = { 'CF-Connecting-IP': clientIp(), Accept: 'application/json', ...extra };
  if (token) h.Authorization = `Bearer ${token}`;
  return { headers: h };
}

function get(path, api) {
  const res = http.get(`${API}${path}`, { ...headers(), tags: { api } });
  const ok = check(res, { [`${api} 200`]: (r) => r.status === 200 });
  businessErrors.add(!ok);
  return res;
}

function login() {
  const acc = ACCOUNTS[__VU % ACCOUNTS.length];
  const res = http.post(`${API}/auth/login`, JSON.stringify({ username: acc.username, password: acc.password }), {
    ...headers({ 'Content-Type': 'application/json' }),
    tags: { api: 'login' },
  });
  loginTime.add(res.timings.duration);
  const ok = check(res, { 'login 200': (r) => r.status === 200 && !!r.json('accessToken') });
  businessErrors.add(!ok);
  token = ok ? res.json('accessToken') : null;
  return acc;
}

export function setup() {
  const res = http.get(`${BASE}/nginx-health`);
  if (res.status !== 200) throw new Error(`Khong goi duoc ${BASE} (nginx-health=${res.status})`);
}

export default function () {
  if (!token) {
    login();
    if (!token) {
      sleep(5);
      return;
    }
  }

  group('Danh sach van ban', () => {
    const list = get('/documents?page=0&size=20', 'list_documents');
    sleep(1 + Math.random());
    const ids = (list.status === 200 && list.json('content')) || [];
    if (ids.length) {
      const pick = ids[Math.floor(Math.random() * ids.length)].id;
      get(`/documents/${pick}`, 'document_detail');
      sleep(1 + Math.random() * 2);
    }
  });

  group('Loc va tim kiem', () => {
    const statuses = ['DRAFT', 'PENDING_PUBLICATION', 'PUBLISHED', 'PROCESSING'];
    get(`/documents?status=${statuses[__ITER % statuses.length]}&page=0&size=20`, 'filter_documents');
    sleep(1);
    get(`/documents?keyword=${encodeURIComponent('DEMO')}&page=0&size=20`, 'search_documents');
    sleep(1 + Math.random());
  });

  group('Cong van den cua toi', () => {
    get('/documents/incoming/my-tasks?page=0&size=20', 'incoming_tasks');
    sleep(1);
  });

  group('Danh muc', () => {
    get('/categories/active?type=DOC_TYPE', 'categories');
    get('/departments/active', 'departments');
    get('/organizations/active', 'organizations');
    sleep(1 + Math.random() * 2);
  });

  // Token song lau hon bai test; thinh thoang dang nhap lai de do ca API dang nhap.
  if (__ITER > 0 && __ITER % 15 === 0) {
    login();
  }
}

export function handleSummary(data) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dir = __ENV.RESULTS_DIR || 'deploy/staging/loadtest/results';
  return {
    stdout: textSummary(data),
    [`${dir}/summary-${stamp}.json`]: JSON.stringify(data, null, 2),
  };
}

function fmt(ms) {
  return ms === undefined ? '-' : `${Math.round(ms)} ms`;
}

function textSummary(data) {
  const m = data.metrics;
  const d = m.http_req_duration.values;
  const lines = [
    '',
    '================ KET QUA KIEM THU TAI DMS ================',
    `Request: ${m.http_reqs.values.count} (${m.http_reqs.values.rate.toFixed(1)}/s)   VU toi da: ${m.vus_max.values.max}`,
    `Ty le loi HTTP: ${(m.http_req_failed.values.rate * 100).toFixed(2)}%   Loi nghiep vu: ${(
      (m.dms_business_errors ? m.dms_business_errors.values.rate : 0) * 100
    ).toFixed(2)}%`,
    `Thoi gian phan hoi: trung binh ${fmt(d.avg)}, trung vi ${fmt(d.med)}, p95 ${fmt(d['p(95)'])}, p99 ${fmt(d['p(99)'])}, max ${fmt(d.max)}`,
    '',
    'Theo API (p95):',
  ];
  for (const [name, metric] of Object.entries(m)) {
    const tag = name.match(/^http_req_duration\{api:(.+)\}$/);
    if (tag) lines.push(`  ${tag[1].padEnd(18)} p95 ${fmt(metric.values['p(95)'])}`);
  }
  lines.push('', 'Nguong:');
  for (const [name, metric] of Object.entries(m)) {
    if (!metric.thresholds) continue;
    for (const [rule, res] of Object.entries(metric.thresholds)) {
      lines.push(`  ${res.ok ? 'DAT     ' : 'KHONG DAT'} ${name} ${rule}`);
    }
  }
  lines.push('==========================================================', '');
  return lines.join('\n');
}
