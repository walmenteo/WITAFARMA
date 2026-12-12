import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  Activity,
  Plus,
  History,
  Settings2,
  Cog,
  ShieldCheck,
  CheckCircle2,
  Clock3,
  Search,
  Menu,
  X,
  Copy,
  Printer,
  Trash2,
  ChevronRight,
  ChevronDown,
  FileText,
  PackageCheck,
  Eye,
  CircleAlert,
  LogOut,
  Save,
  MessageSquare,
  LockKeyhole,
  Users,
  Pencil,
  ArrowLeft,
  Send,
  ClipboardCheck,
  ClipboardList,
  KeyRound,
  Check,
  Package,
  HeartPulse,
  RotateCcw,
  GripVertical
} from 'lucide-react';
import { AuditoriaFarmaceutica } from './AuditoriaFarmaceutica';
import ValidityManagement, { ValidityAlertsPanel } from './ValidityManagement';
import ConferenciaMensal from './ConferenciaMensal';
import BackupCenter from './BackupCenter';
import OfflineLossBook from './OfflineLossBook';
import { defaultSections, defaultQuestionGroups } from './defaultConfig';
import {
  supabase,
  fetchCollection,
  upsertItem,
  replaceCollection,
  deleteItem,
  fetchDismissals,
  upsertUserDismissals,
  isOfflineMode
} from './supabaseClient';
import './styles.css';

const APP_NAME = 'WitaFarma';

const defaultUiPreferences = { navigation: 'side', summaryFontSize: 14, textScale: 100 };
const normalizeUiPreferences = value => ({
  navigation: value?.navigation === 'top' ? 'top' : 'side',
  summaryFontSize: Math.min(22, Math.max(12, Number(value?.summaryFontSize) || 14)),
  textScale: Math.min(125, Math.max(85, Number(value?.textScale) || 100))
});
const APP_SUBTITLE = 'Farmácia Hospitalar';

const KEYS = {
  users: 'pp_users_v2',
  records: 'pp_records_v2',
  sections: 'pp_sections_v2',
  questions: 'pp_questions_v2',
  messages: 'pp_messages_v1',
  notices: 'pp_notices_v1',
  session: 'pp_session_v2',
  sharedSession: 'pp_shared_session_v1',
  lossState: 'pp_loss_book_v1'
};

// ============================================================================
// INTEGRAÇÃO INTOCADA DO CADERNO DE PERDAS
// ============================================================================
const LOSS_BOOK_URL = 'https://rljupoyigwqdwtjbqusu.supabase.co';
const LOSS_BOOK_KEY = 'sb_publishable_83-jFhV4ILNGXGp0sH_q8Q_P7sadK_L';

const lossBookSupabase = supabase;

const UNIVERSAL_RESET_PASSWORD = 'Farmacia@123';
const today = () => new Date().toLocaleDateString('en-CA');
const uid = () => crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`;
const read = (key, fallback) => {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
};
const save = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignora erro de quota local
  }
};
const stamp = () => new Date().toISOString();
const dateBR = d => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR') : '—');
function getUpcomingBirthdayReminders(users = []) {
  const todayDate = new Date();
  todayDate.setHours(12, 0, 0, 0);
  const targets = [
    { date: todayDate, kind: 'today', message: 'Hoje é aniversário de' },
    { date: new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() + 2, 12), kind: 'upcoming', message: 'Daqui a dois dias é aniversário de' }
  ];
  return users
    .filter(user => user?.active !== false && /^\d{4}-\d{2}-\d{2}$/.test(user?.birthDate || ''))
    .flatMap(user => {
      const [, month, day] = user.birthDate.split('-');
      const match = targets.find(target =>
        String(target.date.getMonth() + 1).padStart(2, '0') === month &&
        String(target.date.getDate()).padStart(2, '0') === day
      );
      return match ? [{ id: user.id, name: user.name, kind: match.kind, message: match.message }] : [];
    });
}

const timeBR = iso =>
  iso
    ? new Date(iso).toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      })
    : '—';

const isAuxRole = role => role === 'assistant' || role === 'auxiliary' || role === 'auxiliar';
const isPharmacistOrAdminRole = role =>
  role === 'pharmacist' || role === 'farmaceutico' || role === 'admin';

function BrandMark({ size = 23 }) {
  return <HeartPulse size={size} strokeWidth={2.2} />;
}

function hasMeaningfulPassageData(data) {
  if (!data) return false;
  const hasOrders = Array.isArray(data.orders) && data.orders.length > 0;
  const hasComments = Array.isArray(data.comments) && data.comments.length > 0;
  const hasValues =
    data.values &&
    Object.values(data.values).some(v => v !== undefined && v !== null && String(v).trim() !== '');
  const hasAnswers =
    data.answers &&
    Object.values(data.answers).some(v => v !== undefined && v !== null && String(v).trim() !== '');
  return hasOrders || hasComments || hasValues || hasAnswers;
}

const defaultUsers = [
  {
    id: 'u-admin',
    name: 'Administrador do sistema',
    username: 'admin',
    password: UNIVERSAL_RESET_PASSWORD,
    role: 'admin',
    active: true,
    mustChangePassword: false
  }
];

function normalizeUsersList(list) {
  if (!Array.isArray(list) || list.length === 0) return defaultUsers;
  const existing = list.find(
    u => String(u.username || '').toLowerCase() === 'admin' || u.id === 'u-admin'
  );
  if (existing) {
    return list.map(u =>
      u === existing
        ? {
            ...u,
            id: 'u-admin',
            username: 'admin',
            role: 'admin',
            active: true,
            name: u.name || 'Administrador do sistema',
            mustChangePassword: !!u.mustChangePassword
          }
        : { ...u, mustChangePassword: !!u.mustChangePassword }
    );
  }
  return [
    ...list.map(u => ({ ...u, mustChangePassword: !!u.mustChangePassword })),
    { ...defaultUsers[0] }
  ];
}

function loadUsers() {
  return normalizeUsersList(read(KEYS.users, null));
}

function normalizeNotice(n) {
  if (!n || !n.id) return null;
  const rawReadBy = Array.isArray(n.readBy) ? n.readBy : [];
  const dedupedMap = new Map();
  rawReadBy.forEach(entry => {
    if (!entry?.userId) return;
    const prev = dedupedMap.get(entry.userId);
    if (!prev || String(entry.readAt || '') < String(prev.readAt || '')) {
      dedupedMap.set(entry.userId, {
        userId: entry.userId,
        userName: entry.userName || '',
        readAt: entry.readAt || stamp()
      });
    }
  });
  return {
    ...n,
    active: n.active !== false,
    readBy: Array.from(dedupedMap.values())
  };
}

function mergeNoticesCollections(localList = [], cloudList = []) {
  const byId = new Map();

  [...localList, ...cloudList].forEach(raw => {
    const item = normalizeNotice(raw);
    if (!item) return;
    const existing = byId.get(item.id);
    if (!existing) {
      byId.set(item.id, item);
      return;
    }

    const readMap = new Map();
    [...(existing.readBy || []), ...(item.readBy || [])].forEach(r => {
      if (!r?.userId) return;
      const prev = readMap.get(r.userId);
      if (!prev || String(r.readAt || '') < String(prev.readAt || '')) {
        readMap.set(r.userId, r);
      }
    });

    const isClosed = existing.active === false || item.active === false;
    const closedAt = item.closedAt || existing.closedAt || null;

    byId.set(item.id, {
      ...existing,
      ...item,
      active: !isClosed,
      ...(isClosed && closedAt ? { closedAt } : {}),
      readBy: Array.from(readMap.values())
    });
  });

  return Array.from(byId.values());
}

function normalizeSections(raw) {
  const source =
    Array.isArray(raw) && raw.length
      ? raw
      : defaultSections.map(s => ({ ...s, scope: 'surgery' }));
  return source.map(s => {
    const base = defaultSections.find(x => x.id === s.id);
    if (!base) return { ...s, scope: s.scope || 'surgery' };
    const migrated = {
      ...s,
      scope: s.scope || 'surgery',
      alertOnZero: s.alertOnZero ?? base.alertOnZero ?? false,
      alertOnDivergence: s.alertOnDivergence ?? base.alertOnDivergence ?? false
    };
    if (
      s.id === 'tirofibana' &&
      s.fields?.length === 2 &&
      s.fields[0].label === 'Armário' &&
      s.fields[1].label === 'Prateleira'
    ) {
      migrated.fields = s.fields.map((f, i) => ({
        ...f,
        label: i === 0 ? 'Sistema' : 'Físico'
      }));
    }
    return migrated;
  });
}

function normalizeQuestionItem(q) {
  const isPharmaAudience = q.audience === 'pharmacist' || q.scope === 'pharmacists';
  const audience = isPharmaAudience ? 'pharmacist' : 'auxiliary';
  const scope = isPharmaAudience ? 'pharmacists' : q.scope && q.scope !== 'pharmacists' ? q.scope : 'surgery';
  const responseType =
    q.responseType === 'text' || q.type === 'text' ? 'text' : 'boolean';
  const options =
    responseType === 'text'
      ? []
      : Array.isArray(q.options) && q.options.length > 0
      ? q.options
      : ['Sim', 'Não'];

  const rawJustification = q.justificationByAnswer || {};
  const normalizeJustificationRule = rule => ({
    enabled: Boolean(rule?.enabled),
    required: Boolean(rule?.enabled && rule?.required)
  });

  return {
    ...q,
    audience,
    scope,
    responseType,
    type: responseType === 'text' ? 'text' : 'choice',
    options,
    justificationByAnswer: {
      sim: normalizeJustificationRule(rawJustification.sim),
      nao: normalizeJustificationRule(rawJustification.nao)
    },
    requiredByShift: {
      diurno: Boolean(q.requiredByShift?.diurno),
      noturno: Boolean(q.requiredByShift?.noturno)
    }
  };
}

function normalizeQuestions(raw) {
  if (raw === null || raw === undefined) {
    return defaultQuestionGroups.map(q =>
      normalizeQuestionItem({ ...q, audience: 'auxiliary', scope: 'surgery' })
    );
  }
  if (!Array.isArray(raw)) return [];
  return raw.map(normalizeQuestionItem);
}

function questionResponseFormatLabel(q) {
  if (q?.responseType === 'text' || q?.type === 'text') return 'Texto livre';
  const opts = Array.isArray(q?.options) ? q.options : [];
  if (opts.length === 2 && opts[0] === 'Sim' && opts[1] === 'Não') return 'Sim ou Não';
  return opts.length ? opts.join(' / ') : 'Sim ou Não';
}

function getQuestionJustificationRule(question, answer) {
  const normalized = String(answer || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  if (normalized === 'sim') return question?.justificationByAnswer?.sim || null;
  if (normalized === 'nao') return question?.justificationByAnswer?.nao || null;
  return null;
}

function normalizeLossUnit(item) {
  const raw =
    item?.unidade_id ??
    item?.unit ??
    item?.unidade ??
    item?.farmacia ??
    item?.pharmacy ??
    item?.sector ??
    item?.setor ??
    '';
  const v = String(raw).trim().toLowerCase();
  if (!v) return null;
  if (v === 'u1' || v === 'central' || v.includes('central')) return 'central';
  if (
    v === 'u2' ||
    v === 'surgery' ||
    v.includes('cirurg') ||
    v.includes('cco') ||
    v.includes('surgery')
  ) {
    return 'surgery';
  }
  return null;
}

function isPendingLossStatus(status) {
  const s = String(status || '').trim().toUpperCase();
  const sl = String(status || '').trim().toLowerCase();
  if (
    !s ||
    s.includes('BAIXAD') ||
    s.includes('CONCLUID') ||
    s.includes('CONCLUÍD') ||
    s.includes('RESOLV') ||
    s.includes('FINALIZ') ||
    s.includes('CANCEL') ||
    s.includes('EXCLU') ||
    sl === 'done' ||
    sl === 'completed' ||
    sl === 'resolved' ||
    sl === 'archived' ||
    sl === 'cancelled' ||
    sl === 'canceled'
  ) {
    return false;
  }
  return (
    s === 'PENDENTE_BAIXA' ||
    s === 'PENDENTE' ||
    s === 'AGUARDANDO_BAIXA' ||
    sl === 'pending'
  );
}

function getPendingLossCountsByUnit(payload) {
  const rawRecords = Array.isArray(payload?.records)
    ? payload.records
    : Array.isArray(payload?.items)
    ? payload.items
    : Array.isArray(payload?.losses)
    ? payload.losses
    : Array.isArray(payload)
    ? payload
    : [];

  const counts = { surgery: 0, central: 0, total: 0 };
  rawRecords.forEach(r => {
    if (!r || typeof r !== 'object') return;
    if (!isPendingLossStatus(r.status || r.situacao || r.state)) return;
    const u = normalizeLossUnit(r);
    if (u === 'central') {
      counts.central += 1;
      counts.total += 1;
    } else if (u === 'surgery') {
      counts.surgery += 1;
      counts.total += 1;
    }
  });
  return counts;
}

const requestTypes = ['Medicamento', 'Consumo', 'Solução', 'Material', 'Outros'];
const UNITS = [
  { value: 'surgery', label: 'Farmácia CCO (Centro Cirúrgico)', short: 'Farmácia CCO (Centro Cirúrgico)' },
  { value: 'central', label: 'Farmácia Central', short: 'Farmácia Central' }
];
const unitLabel = value => {
  if (value === 'pharmacists') return 'Somente Farmacêuticos';
  return (
    UNITS.find(x => x.value === value)?.label ||
    (value === 'both' ? 'As duas unidades' : 'Farmácia CCO (Centro Cirúrgico)')
  );
};

const roleLabel = role => {
  if (role === 'admin') return 'Administrador';
  if (role === 'pharmacist' || role === 'farmaceutico') return 'Farmacêutico';
  return 'Auxiliar';
};

export default function App() {
  const [users, setUsers] = useState(() => loadUsers());
  const [records, setRecords] = useState(() => read(KEYS.records, []));
  const [messages, setMessages] = useState(() => read(KEYS.messages, []));
  const [notices, setNotices] = useState(() =>
    mergeNoticesCollections(read(KEYS.notices, []), [])
  );
  const [sections, setSections] = useState(() => normalizeSections(read(KEYS.sections, null)));
  const [questions, setQuestions] = useState(() => normalizeQuestions(read(KEYS.questions, null)));
  const [session, setSession] = useState(() => {
    if (isOfflineMode()) return { userId: 'u-admin', at: stamp(), unit: 'surgery' };
    try {
      const saved = JSON.parse(sessionStorage.getItem(KEYS.session) || 'null');
      return saved?.unit === 'both' ? { ...saved, unit: null } : saved;
    } catch {
      return null;
    }
  });
  const [uiPreferences, setUiPreferences] = useState(() => normalizeUiPreferences(read('pp_ui_preferences_' + (session?.userId || 'guest'), defaultUiPreferences)));
  const [dismissedAlerts, setDismissedAlerts] = useState(() => read('pp_alert_dismissals_v1', {}));
  const [auditEvents, setAuditEvents] = useState(() => read('pp_audit_v1', []));
  const [pendingLossCounts, setPendingLossCounts] = useState({ surgery: 0, central: 0, total: 0 });
  const [lossCountsFresh, setLossCountsFresh] = useState(false);
  const [lossCountsChecked, setLossCountsChecked] = useState(false);
  const [lossTabNotice, setLossTabNotice] = useState('');
  const [cloudConnected, setCloudConnected] = useState(false);
  const [cloudLabel, setCloudLabel] = useState('Conectando Supabase...');
  const [page, setPage] = useState('dashboard');
  const [composerKind, setComposerKind] = useState('standard');
  const [selected, setSelected] = useState(null);
  const [mobile, setMobile] = useState(false);
  const [openNavGroup, setOpenNavGroup] = useState('');
  const [auditSubmenuOpen, setAuditSubmenuOpen] = useState(false);
  const [passageMenuOpen, setPassageMenuOpen] = useState(false);
  const [appearanceMenuOpen, setAppearanceMenuOpen] = useState(false);
  const [dismissedBirthdayAlerts, setDismissedBirthdayAlerts] = useState(() => read('pp_birthday_dismissals_v1', {}));

  const hydratedRef = useRef(false);
  const noticesRef = useRef(notices);
  const lossRefreshRequestRef = useRef(0);
  const navigationRef = useRef(null);
  const appearanceRef = useRef(null);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = `${APP_NAME} · ${APP_SUBTITLE}`;
    }
  }, []);

  useEffect(() => {
    noticesRef.current = notices;
  }, [notices]);

  useEffect(() => {
    const closeNavigationOnOutsideClick = event => {
      if (!navigationRef.current?.contains(event.target)) {
        setOpenNavGroup('');
        setPassageMenuOpen(false);
      }
      if (!appearanceRef.current?.contains(event.target)) setAppearanceMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeNavigationOnOutsideClick);
    return () => document.removeEventListener('pointerdown', closeNavigationOnOutsideClick);
  }, []);

  useEffect(() => save(KEYS.users, users), [users]);
  useEffect(() => save(KEYS.records, records), [records]);
  useEffect(() => save(KEYS.messages, messages), [messages]);
  useEffect(() => save(KEYS.notices, notices), [notices]);
  useEffect(() => save(KEYS.sections, sections), [sections]);
  useEffect(() => save(KEYS.questions, questions), [questions]);
  useEffect(() => {
    try {
      if (session) sessionStorage.setItem(KEYS.session, JSON.stringify(session));
      else sessionStorage.removeItem(KEYS.session);
    } catch {
      // A consulta offline também funciona quando o navegador bloqueia storage em file://.
    }
  }, [session]);
  useEffect(() => save('pp_alert_dismissals_v1', dismissedAlerts), [dismissedAlerts]);
  useEffect(() => save('pp_audit_v1', auditEvents), [auditEvents]);

  const current = users.find(u => u.id === session?.userId && u.active);
  const admin = current?.role === 'admin';
  const pharmacist = admin || current?.role === 'pharmacist' || current?.role === 'farmaceutico';

  useEffect(() => {
    if (!current?.id) return;
    const localPreferences = read('pp_ui_preferences_' + current.id, null);
    const next = normalizeUiPreferences(current.uiPreferences || localPreferences || defaultUiPreferences);
    setUiPreferences(next);
    save('pp_ui_preferences_' + current.id, next);
  }, [current?.id, current?.uiPreferences]);

  const dismissBirthdayAlert = person => {
    // Cada conta dispensa seus próprios avisos, sem ocultá-los dos demais usuários.
    const key = today() + '-' + (current?.id || 'guest') + '-' + person.id;
    const next = { ...dismissedBirthdayAlerts, [key]: true };
    setDismissedBirthdayAlerts(next);
    save('pp_birthday_dismissals_v1', next);
  };

  const updateUiPreferences = patch => {
    const next = normalizeUiPreferences({ ...uiPreferences, ...patch });
    setUiPreferences(next);
    if (!current?.id) return;
    save('pp_ui_preferences_' + current.id, next);
    const updatedUser = { ...current, uiPreferences: next };
    setUsers(previous => previous.map(user => user.id === current.id ? updatedUser : user));
    if (hydratedRef.current) {
      upsertItem('pp_users', updatedUser).catch(error => {
        console.warn('Não foi possível sincronizar as preferências de interface:', error?.message || error);
      });
    }
  };

  useEffect(() => {
    if (session && current) {
      save(KEYS.sharedSession, {
        userId: current.id,
        name: current.name,
        username: current.username,
        role: current.role,
        unit: session.unit || null,
        loggedAt: session.at || stamp()
      });
    } else if (!session) {
      try {
        localStorage.removeItem(KEYS.sharedSession);
      } catch {
        // ignora erro de armazenamento local
      }
    }
  }, [session, current]);

  const logoutSession = useCallback(() => {
    setSession(null);
    try {
      localStorage.removeItem(KEYS.sharedSession);
    } catch {
      // ignora erro de armazenamento local
    }
  }, []);

  const refreshPendingLossCount = useCallback(async () => {
    const requestId = ++lossRefreshRequestRef.current;

    if (!lossBookSupabase) {
      if (requestId === lossRefreshRequestRef.current) {
        setLossCountsFresh(false);
        setLossCountsChecked(true);
      }
      return null;
    }

    try {
      const { data, error } = await lossBookSupabase
        .from('app_state')
        .select('payload, updated_at')
        .eq('id', 1)
        .maybeSingle();

      if (error) throw error;

      // Uma consulta mais nova já foi iniciada: descarta esta resposta
      // para impedir que dados antigos sobrescrevam o contador atualizado.
      if (requestId !== lossRefreshRequestRef.current) return null;

      const payload =
        data?.payload && typeof data.payload === 'object'
          ? data.payload
          : null;

      const hasRecordsArray =
        Array.isArray(payload?.records) ||
        Array.isArray(payload?.items) ||
        Array.isArray(payload?.losses) ||
        Array.isArray(payload);

      // Ausência de registro ou payload inesperado não significa zero perdas.
      if (!data || !payload || !hasRecordsArray) {
        throw new Error('O Supabase não retornou a lista de perdas esperada.');
      }

      const counts = getPendingLossCountsByUnit(payload);

      save(KEYS.lossState, payload);
      setPendingLossCounts(counts);
      setLossCountsFresh(true);
      setLossCountsChecked(true);
      return counts;
    } catch (error) {
      // Só a consulta mais recente pode alterar o estado de sincronização.
      if (requestId === lossRefreshRequestRef.current) {
        console.warn('Não foi possível atualizar o aviso de perdas:', error);
        setLossCountsFresh(false);
        setLossCountsChecked(true);
      }
      return null;
    }
  }, []);

  useEffect(() => {
    refreshPendingLossCount();
    const onFocus = () => refreshPendingLossCount();
    const interval = setInterval(() => refreshPendingLossCount(), 6000);
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [refreshPendingLossCount]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [
          cloudUsers,
          cloudPassages,
          cloudMessages,
          cloudNotices,
          cloudSections,
          cloudQuestions,
          cloudAudit,
          cloudDismissals
        ] = await Promise.all([
          fetchCollection('pp_users'),
          fetchCollection('pp_passages'),
          fetchCollection('pp_messages'),
          fetchCollection('pp_notices'),
          fetchCollection('pp_config_sections'),
          fetchCollection('pp_config_questions'),
          fetchCollection('pp_audit_events'),
          fetchDismissals()
        ]);
        if (cancelled) return;

        if (cloudUsers.length > 0) {
          setUsers(normalizeUsersList(cloudUsers));
        } else {
          const initialUsers = loadUsers();
          setUsers(initialUsers);
          await replaceCollection('pp_users', initialUsers);
        }

        if (cloudPassages.length > 0) {
          setRecords(cloudPassages);
        } else {
          const localRecs = read(KEYS.records, []);
          if (localRecs.length > 0) {
            await replaceCollection('pp_passages', localRecs);
          }
        }

        if (cloudMessages.length > 0) {
          setMessages(cloudMessages);
        } else {
          const localMsgs = read(KEYS.messages, []);
          if (localMsgs.length > 0) {
            await replaceCollection('pp_messages', localMsgs);
          }
        }

        const localNotices = read(KEYS.notices, []);
        const mergedNotices = mergeNoticesCollections(localNotices, cloudNotices || []);
        setNotices(mergedNotices);
        if (mergedNotices.length > 0 && (cloudNotices || []).length === 0) {
          await replaceCollection('pp_notices', mergedNotices);
        }

        if (cloudSections.length > 0) {
          setSections(normalizeSections(cloudSections));
        } else {
          const baseSecs = normalizeSections(read(KEYS.sections, null));
          setSections(baseSecs);
          await replaceCollection('pp_config_sections', baseSecs);
        }

        const hasLocalQuestionsKey = localStorage.getItem(KEYS.questions) !== null;
        if (cloudQuestions.length > 0 || hasLocalQuestionsKey) {
          if (cloudQuestions.length > 0) {
            setQuestions(normalizeQuestions(cloudQuestions));
          } else {
            setQuestions(normalizeQuestions(read(KEYS.questions, [])));
          }
        } else {
          const baseQs = normalizeQuestions(null);
          setQuestions(baseQs);
          await replaceCollection('pp_config_questions', baseQs);
        }

        if (cloudAudit.length > 0) {
          setAuditEvents(cloudAudit);
        }

        if (cloudDismissals && Object.keys(cloudDismissals).length > 0) {
          setDismissedAlerts(cloudDismissals);
        }

        hydratedRef.current = true;
        setCloudConnected(true);
        setCloudLabel(isOfflineMode() ? 'Consulta offline' : 'Supabase conectado');
      } catch (err) {
        if (cancelled) return;
        hydratedRef.current = true;
        setCloudConnected(false);
        setCloudLabel('Modo local (verifique SQL/chave)');
        console.warn('Falha ao sincronizar com Supabase:', err?.message || err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const openLossBookInOwnTab = useCallback(
    options => {
      const targetUnit = options?.unit || '';
      const targetTab = options?.tab || '';
      const focusCode = options?.focusCode || '';

      setMobile(false);
      setLossTabNotice('');

      if (current) {
        save(KEYS.sharedSession, {
          userId: current.id,
          name: current.name,
          username: current.username,
          role: current.role,
          unit: targetUnit || session?.unit || null,
          loggedAt: session?.at || stamp()
        });
      }

      if (targetUnit || targetTab || focusCode) {
        save('pp_loss_book_intent_v1', {
          unit: targetUnit || null,
          tab: targetTab || null,
          focusCode: Boolean(focusCode),
          at: stamp()
        });
      }

      const targetUrl = (() => {
        try {
          const url = new URL('./caderno-de-perdas.html', window.location.href);
          url.searchParams.set('modulo', 'caderno_perdas');
          if (current?.id) url.searchParams.set('uid', current.id);
          if (targetUnit) url.searchParams.set('unidade', targetUnit);
          if (targetTab) url.searchParams.set('aba', targetTab);
          if (focusCode) url.searchParams.set('foco', focusCode);
          return url.toString();
        } catch {
          return './caderno-de-perdas.html';
        }
      })();

      const opened = window.open(targetUrl, 'caderno_de_perdas_tab');
      if (!opened) {
        setLossTabNotice(
          'O navegador bloqueou a abertura da nova aba do Caderno de Perdas. Permita pop-ups para este site ou abra o link diretamente.'
        );
      } else {
        // A abertura precisa retornar a referência para detectar bloqueio real.
        // Depois disso, removemos a referência opener para evitar acesso à aba principal.
        try {
          opened.opener = null;
        } catch {
          // A aba já pode ter sido isolada pelo navegador.
        }
      }
    },
    [current, session]
  );

  const nav = (p, kind = 'standard') => {
    if (p === 'losses') {
      if (isOfflineMode()) {
        setPage('losses-offline');
        setSelected(null);
        setOpenNavGroup('');
        setPassageMenuOpen(false);
        setMobile(false);
        return;
      }
      openLossBookInOwnTab({
        unit: session?.unit || '',
        tab: 'registrar',
        focusCode: 'registrar'
      });
      setOpenNavGroup('');
      setPassageMenuOpen(false);
      setMobile(false);
      return;
    }
    if (kind === 'pharmacist' && !pharmacist) {
      setPage('dashboard');
      setSelected(null);
      setMobile(false);
      return;
    }
    if ((p === 'settings' || p === 'users' || p === 'audit' || p === 'auditoria-farmaceutica' || p === 'auditoria-config' || p === 'auditoria-dashboard' || p === 'auditoria-historico' || p === 'validity-settings') && !pharmacist) {
      setPage('dashboard');
      setSelected(null);
      setMobile(false);
      return;
    }
    setComposerKind(kind);
    setPage(p);
    setSelected(null);
    setOpenNavGroup('');
    setPassageMenuOpen(false);
    setMobile(false);
  };

  const open = r => {
    setSelected(r);
    setPage('detail');
    setOpenNavGroup('');
    setPassageMenuOpen(false);
  };

  const syncPassage = async rec => {
    if (!hydratedRef.current || !rec?.id) return;
    try {
      await upsertItem('pp_passages', rec);
      setCloudConnected(true);
      setCloudLabel('Supabase conectado');
    } catch (e) {
      console.warn('Erro ao salvar passagem no Supabase:', e?.message || e);
    }
  };

  const updateRecord = (id, patch) => {
    setRecords(old =>
      old.map(r => {
        if (r.id !== id) return r;
        const updated = { ...r, ...patch, updatedAt: stamp() };
        syncPassage(updated);
        return updated;
      })
    );
  };

  const autoSaveRecord = useCallback(record => {
    if (!record?.id) return;
    if (record.status === 'draft' && !hasMeaningfulPassageData(record)) {
      return;
    }
    setRecords(old => {
      const exists = old.some(r => r.id === record.id);
      return exists
        ? old.map(r => (r.id === record.id ? { ...r, ...record } : r))
        : [record, ...old];
    });
    if (hydratedRef.current) {
      upsertItem('pp_passages', record).catch(() => {});
    }
  }, []);

  const persistMessages = nextMessages => {
    setMessages(nextMessages);
    if (hydratedRef.current) {
      replaceCollection('pp_messages', nextMessages).catch(() => {});
    }
  };

  const createConferenceNotice = async ({ period, employee, alerts }) => {
    if (!period || !Array.isArray(alerts) || !alerts.length) return;
    const lines = alerts.map(item => {
      const flags = [item.divergence ? 'divergência físico × Tasy' : '', item.shortage ? 'estoque zerado/abaixo do mínimo' : ''].filter(Boolean).join(' e ');
      return `• ${item.name} (Tasy ${item.code || 'sem código'}): ${flags}. Físico: ${item.physical}; Tasy: ${item.tasy}; CAF: ${item.caf}.`;
    });
    const notice = normalizeNotice({
      id: 'monthly-stock-' + period.id,
      title: 'Conferência CCO: divergências/estoque crítico',
      body: `Semana de ${dateBR(period.plannedStart)} a ${dateBR(period.dueDate)}. Responsável: ${employee?.name || period.employeeName}.\\n\\n${lines.join('\\n')}`,
      audience: 'pharmacists',
      authorId: 'system-monthly-stock',
      authorName: 'WITAFARMA · Conferência Semanal',
      authorRole: 'Sistema',
      createdAt: stamp(),
      active: true,
      readBy: []
    });
    setNotices(old => {
      const next = [notice, ...old.filter(item => item.id !== notice.id)];
      if (hydratedRef.current) upsertItem('pp_notices', notice).catch(() => {});
      return next;
    });
  };

  const createNotice = async ({ title, body, audience }) => {
    const canCreate = Boolean(pharmacist);
    if (!current || !canCreate) return;
    const notice = normalizeNotice({
      id: uid(),
      title: title.trim(),
      body: body.trim(),
      audience,
      authorId: current.id,
      authorName: current.name,
      authorRole: roleLabel(current.role),
      createdAt: stamp(),
      active: true,
      readBy: []
    });
    setNotices(old => [notice, ...old]);
    if (hydratedRef.current) {
      await upsertItem('pp_notices', notice).catch(() => {});
    }
  };

  const confirmNoticeRead = async noticeId => {
    if (!current?.id || !noticeId) return;
    const target = noticesRef.current.find(n => n.id === noticeId);
    if (!target) return;

    const alreadyRead = (target.readBy || []).some(r => r.userId === current.id);
    if (alreadyRead) return;

    const updatedNotice = normalizeNotice({
      ...target,
      readBy: [
        ...(target.readBy || []),
        { userId: current.id, userName: current.name, readAt: stamp() }
      ]
    });

    const nextList = noticesRef.current.map(n => (n.id === noticeId ? updatedNotice : n));
    setNotices(nextList);
    save(KEYS.notices, nextList);

    if (hydratedRef.current) {
      await upsertItem('pp_notices', updatedNotice).catch(() => {});
    }
  };

  const closeNotice = async noticeId => {
    if (!current?.id || !noticeId) return;
    const target = noticesRef.current.find(n => n.id === noticeId);
    if (!target || target.authorId !== current.id) return;

    const closedAt = stamp();
    const targetSnapshot = users
      .filter(u => u.active !== false && (target.audience !== 'aux' || isAuxRole(u.role)))
      .map(u => ({
        userId: u.id,
        userName: u.name,
        role: roleLabel(u.role),
        readAt: (target.readBy || []).find(entry => entry.userId === u.id)?.readAt || null
      }));
    const updatedNotice = normalizeNotice({
      ...target,
      active: false,
      archived: true,
      archivedAt: closedAt,
      closedAt,
      archivedBy: current.id,
      archivedByName: current.name,
      targetSnapshot
    });

    const nextList = noticesRef.current.map(n => (n.id === noticeId ? updatedNotice : n));
    setNotices(nextList);
    save(KEYS.notices, nextList);

    if (hydratedRef.current) {
      await upsertItem('pp_notices', updatedNotice).catch(() => {});
    }
  };

  const deleteArchivedNotice = async noticeId => {
    if (!admin || !noticeId) return;
    const target = noticesRef.current.find(n => n.id === noticeId);
    if (!target || !(target.archived || target.archivedAt || (target.active === false && target.closedAt))) return;
    const nextList = noticesRef.current.filter(n => n.id !== noticeId);
    setNotices(nextList);
    save(KEYS.notices, nextList);
    if (hydratedRef.current) await deleteItem('pp_notices', noticeId).catch(() => {});
  };

  const deleteAllArchivedNotices = async () => {
    if (!admin) return;
    const nextList = noticesRef.current.filter(n => !(n.archived || n.archivedAt || (n.active === false && n.closedAt)));
    const removed = noticesRef.current.filter(n => !nextList.some(item => item.id === n.id));
    setNotices(nextList);
    save(KEYS.notices, nextList);
    if (hydratedRef.current) {
      await Promise.all(removed.map(n => deleteItem('pp_notices', n.id).catch(() => {})));
    }
  };

  const persistUsers = nextUsers => {
    const normalized = normalizeUsersList(nextUsers);
    setUsers(normalized);
    if (hydratedRef.current) {
      replaceCollection('pp_users', normalized).catch(() => {});
    }
  };

  const persistSections = nextSections => {
    const normalized = normalizeSections(nextSections);
    setSections(normalized);
    if (hydratedRef.current) {
      replaceCollection('pp_config_sections', normalized).catch(() => {});
    }
  };

  const recordAudit = useCallback(ev => {
    const normalizedEvent = {
      ...ev,
      id: ev.id || uid(),
      at: ev.at || stamp()
    };
    setAuditEvents(v => [normalizedEvent, ...v]);
    if (hydratedRef.current && normalizedEvent?.id) {
      upsertItem('pp_audit_events', normalizedEvent).catch(() => {});
    }
  }, []);

  const recordQuestionAudit = useCallback(
    ({ operation, question, previousQuestion = null }) => {
      if (!current || !pharmacist) return;
      const nowIso = stamp();
      const targetItem = question || previousQuestion || {};
      const isPharma =
        targetItem.audience === 'pharmacist' || targetItem.scope === 'pharmacists';
      const category = isPharma ? 'FARMACÊUTICO' : 'AUXILIAR';

      const event = {
        id: uid(),
        entityType: 'question',
        operation, // 'CRIAÇÃO' | 'EDIÇÃO' | 'EXCLUSÃO'
        category,
        questionId: targetItem.id || '',
        questionTitle:
          operation === 'EXCLUSÃO'
            ? previousQuestion?.title || targetItem.title || ''
            : question?.title || '',
        previousContent:
          operation === 'EDIÇÃO'
            ? {
                title: previousQuestion?.title || '',
                responseType: questionResponseFormatLabel(previousQuestion || {}),
                options: previousQuestion?.options || [],
                requiredByShift: previousQuestion?.requiredByShift || {},
                justificationByAnswer: previousQuestion?.justificationByAnswer || {},
                category
              }
            : null,
        newContent:
          operation === 'CRIAÇÃO' || operation === 'EDIÇÃO'
            ? {
                title: question?.title || '',
                responseType: questionResponseFormatLabel(question || {}),
                options: question?.options || [],
                requiredByShift: question?.requiredByShift || {},
                justificationByAnswer: question?.justificationByAnswer || {},
                category
              }
            : null,
        deletedContent:
          operation === 'EXCLUSÃO'
            ? {
                title: previousQuestion?.title || targetItem.title || '',
                responseType: questionResponseFormatLabel(previousQuestion || targetItem),
                options: previousQuestion?.options || targetItem.options || [],
                category
              }
            : null,
        actor: current.name,
        actorName: current.name,
        actorId: current.id,
        actorUsername: current.username || '',
        actorRole: roleLabel(current.role),
        operationDate: dateBR(nowIso.slice(0, 10)),
        operationTime: timeBR(nowIso),
        at: nowIso,
        action: `Pergunta (${category}) — ${operation}`,
        details:
          operation === 'CRIAÇÃO'
            ? `Criada por ${current.name} (@${current.username}) em ${dateBR(
                nowIso.slice(0, 10)
              )} às ${timeBR(nowIso)} · Formato: ${questionResponseFormatLabel(
                question
              )} · Enunciado: "${question?.title || ''}"`
            : operation === 'EDIÇÃO'
            ? `Editada por ${current.name} (@${current.username}) em ${dateBR(
                nowIso.slice(0, 10)
              )} às ${timeBR(nowIso)} · Anterior: "${
                previousQuestion?.title || ''
              }" (${questionResponseFormatLabel(previousQuestion || {})}) → Novo: "${
                question?.title || ''
              }" (${questionResponseFormatLabel(question || {})})`
            : `Excluída por ${current.name} (@${current.username}) em ${dateBR(
                nowIso.slice(0, 10)
              )} às ${timeBR(nowIso)} · Conteúdo excluído: "${
                previousQuestion?.title || targetItem.title || ''
              }" (${questionResponseFormatLabel(previousQuestion || targetItem)})`
      };

      recordAudit(event);
    },
    [current, pharmacist, recordAudit]
  );

  const persistQuestions = (nextQuestions, auditMeta = null) => {
    if (!pharmacist) return;
    const normalized = normalizeQuestions(nextQuestions);
    setQuestions(normalized);
    save(KEYS.questions, normalized);
    if (hydratedRef.current) {
      replaceCollection('pp_config_questions', normalized).catch(() => {});
    }
    if (auditMeta?.operation) {
      recordQuestionAudit(auditMeta);
    }
  };

  const isPharmacistPassage = rec => rec?.passageKind === 'pharmacist';

  const canAccessRecord = rec => {
    if (!current || !rec) return false;
    if (isPharmacistPassage(rec)) {
      // Regra obrigatória: farmacêuticos compartilham passagens entre todos os setores
      return Boolean(pharmacist);
    }
    // Auxiliares e demais fluxos setoriais permanecem restritos ao setor ativo
    return rec.unit === session?.unit;
  };

  const scopedRecords = records.filter(canAccessRecord);
  const unitRecords = scopedRecords;

  const visibleAlerts = getStockAlerts(
    pharmacist ? scopedRecords : unitRecords,
    sections
  ).filter(a => !(dismissedAlerts[current?.id] || []).includes(a.key));

  const visibleThreads = messages.filter(
    m => m.senderId === current?.id || (m.recipientIds || []).includes(current?.id)
  );
  const unreadThreads = visibleThreads.filter(m => {
    const last = [...(m.posts || [])].slice(-1)[0];
    return last && last.authorId !== current?.id && !(m.readBy || []).includes(current.id);
  });
  const unreadMessages = unreadThreads.length;

  const chooseUnit = value => {
    if (!current?.id) return;
    save(`pp_last_unit_${current.id}`, value);
    setSession(v => ({ ...(v || {}), userId: current.id, at: v?.at || stamp(), unit: value }));
    setPage('dashboard');
    setSelected(null);
  };

  const dismissAlert = key => {
    if (!current?.id) return;
    const nextUserKeys = [...new Set([...(dismissedAlerts[current.id] || []), key])];
    setDismissedAlerts(v => ({ ...v, [current.id]: nextUserKeys }));
    if (hydratedRef.current) {
      upsertUserDismissals(current.id, nextUserKeys).catch(() => {});
    }
  };

  const deletePassage = id => {
    const target = records.find(r => r.id === id);
    if (!target) return;
    const canDelete = admin || (target.status === 'draft' && target.createdById === current?.id);
    if (!canDelete) return;
    recordAudit({
      id: uid(),
      entityType: 'passage',
      actor: current.name,
      action: admin ? 'Exclusão administrativa de passagem' : 'Exclusão do próprio rascunho',
      details: `${unitLabel(target.unit)} · ${dateBR(target.date)} · ${target.shift} · ${target.createdBy}`,
      at: stamp()
    });
    setRecords(v => v.filter(r => r.id !== id));
    if (hydratedRef.current) {
      deleteItem('pp_passages', id).catch(() => {});
    }
  };

  const resetPassagesOnly = () => {
    if (!admin) return;
    const count = records.length;
    setRecords([]);
    if (hydratedRef.current) {
      replaceCollection('pp_passages', []).catch(() => {});
    }
    recordAudit({
      id: uid(),
      entityType: 'passage_reset',
      actor: current.name,
      action: 'Reset de passagens de homologação',
      details: `${count} passagem(ns) removida(s) de todas as unidades (usuários e Caderno de Perdas mantidos)`,
      at: stamp()
    });
  };

  const resetAuditOnly = () => {
    if (!admin) return;
    const preservedQuestionEvents = auditEvents.filter(e => e?.entityType === 'question');
    const removableCount = auditEvents.length - preservedQuestionEvents.length;
    setAuditEvents(preservedQuestionEvents);
    if (hydratedRef.current) {
      replaceCollection('pp_audit_events', preservedQuestionEvents).catch(() => {});
    }
    recordAudit({
      id: uid(),
      entityType: 'audit_reset',
      actor: current.name,
      action: 'Reset de auditoria operacional',
      details: `${removableCount} evento(s) operacional(is) limpo(s); auditoria de perguntas preservada`,
      at: stamp()
    });
  };

  const resetNoticesBoard = () => {
    if (!admin) return;
    const count = noticesRef.current.length;
    setNotices([]);
    save(KEYS.notices, []);
    if (hydratedRef.current) {
      replaceCollection('pp_notices', []).catch(() => {});
    }
    recordAudit({
      id: uid(),
      entityType: 'notices_reset',
      actor: current.name,
      action: 'Reset de avisos do quadro',
      details: `${count} aviso(s) removido(s) do quadro de avisos (usuários e Caderno de Perdas mantidos)`,
      at: stamp()
    });
  };

  const resetHomologationData = () => {
    if (!admin) return;
    const passagesCount = records.length;
    const preservedQuestionEvents = auditEvents.filter(e => e?.entityType === 'question');
    setRecords([]);
    setAuditEvents(preservedQuestionEvents);
    if (hydratedRef.current) {
      replaceCollection('pp_passages', []).catch(() => {});
      replaceCollection('pp_audit_events', preservedQuestionEvents).catch(() => {});
    }
    recordAudit({
      id: uid(),
      entityType: 'homologation_reset',
      actor: current.name,
      action: 'Reset geral de homologação',
      details: `${passagesCount} passagem(ns) zerada(s); auditoria de perguntas, usuários e Caderno de Perdas preservados`,
      at: stamp()
    });
  };

  const completeForcedPasswordChange = newPassword => {
    if (!current) return;
    persistUsers(
      users.map(u =>
        u.id === current.id ? { ...u, password: newPassword, mustChangePassword: false } : u
      )
    );
  };

  if (!current) {
    return (
      <Login
        users={users}
        onLogin={u => {
          if (!u?.id) return;
          const last = read(`pp_last_unit_${u.id}`, null);
          setSession({ userId: u.id, at: stamp(), unit: last || null });
        }}
      />
    );
  }

  if (current.mustChangePassword) {
    return (
      <ForcePasswordChange
        user={current}
        onConfirm={completeForcedPasswordChange}
        onLogout={logoutSession}
      />
    );
  }

  if (!session?.unit) {
    return (
      <UnitSelector
        user={current}
        onSelect={chooseUnit}
        onLogout={logoutSession}
      />
    );
  }

  return (
    <div className={`app-shell ${uiPreferences.navigation === "top" ? "nav-top" : "nav-side"}`}>
      <aside className={`sidebar ${mobile ? 'open' : ''}`}>
        <div className="brand">
          <div className="brand-mark">
            <BrandMark size={23} />
          </div>
          <div>
            <strong>{APP_NAME}</strong>
            <small>{APP_SUBTITLE}</small>
          </div>
          <button className="icon-btn mobile-close" onClick={() => setMobile(false)}>
            <X />
          </button>
        </div>
        <nav ref={navigationRef} className="primary-navigation" aria-label="Navegação principal">
          <div className="nav-group">
            <button
              type="button"
              className={`nav-group-toggle ${openNavGroup === 'operation' ? 'expanded' : ''} ${['dashboard','new','drafts','edit','inbox','history','messages','conferencia-mensal'].includes(page) ? 'section-active' : ''}`}
              aria-expanded={openNavGroup === 'operation'}
              onClick={() => setOpenNavGroup(value => value === 'operation' ? '' : 'operation')}
            >
              <Activity size={17} />
              <span>Operação</span>
              <ChevronDown className="nav-group-chevron" size={16} />
            </button>
            {openNavGroup === 'operation' && (
              <div className="nav-submenu">
                <NavItem icon={<Activity />} label="Visão geral" active={page === 'dashboard'} onClick={() => nav('dashboard')} />
                <NavItem
                  icon={<Plus />}
                  label="Passagem de Plantão"
                  active={['new','drafts','edit','inbox','history'].includes(page)}
                  onClick={() => setPassageMenuOpen(value => !value)}
                />
                {passageMenuOpen && (
                  <div className="nav-nested">
                    <NavItem icon={<Plus />} label="Passagem do Auxiliar" active={page === 'new' && composerKind === 'standard'} onClick={() => nav('new', 'standard')} />
                    {pharmacist && <NavItem icon={<ShieldCheck />} label="Passagem do Farmacêutico" active={page === 'new' && composerKind === 'pharmacist'} onClick={() => nav('new', 'pharmacist')} />}
                    <NavItem icon={<ClipboardCheck />} label="Continuar passagem" active={page === 'drafts' || page === 'edit'} onClick={() => nav('drafts')} />
                    <NavItem icon={<CheckCircle2 />} label="Receber plantão" active={page === 'inbox'} onClick={() => nav('inbox')} />
                    <NavItem icon={<History />} label="Histórico" active={page === 'history'} onClick={() => nav('history')} />
                  </div>
                )}
                <NavItem icon={<MessageSquare />} label={unreadMessages ? `Mensagens (${unreadMessages})` : 'Mensagens'} active={page === 'messages'} onClick={() => nav('messages')} />
                <NavItem icon={<FileText />} label="Avisos Arquivados" active={page === 'notice-archive'} onClick={() => nav('notice-archive')} />
                <NavItem icon={<Package />} label="Caderno de Perdas" active={false} onClick={() => nav('losses')} />
                <NavItem icon={<ClipboardCheck />} label="Conferência Semanal — Centro Cirúrgico" active={page === 'conferencia-mensal'} onClick={() => nav('conferencia-mensal')} />
                {pharmacist && <NavItem icon={<ClipboardCheck />} label="Iniciar Auditoria" active={page === 'iniciar-auditoria'} onClick={() => nav('iniciar-auditoria')} />}
              </div>
            )}
          </div>
          <div className="nav-group">
            <button
              type="button"
              className={`nav-group-toggle ${openNavGroup === 'validity' ? 'expanded' : ''} ${String(page).startsWith('validity') ? 'section-active' : ''}`}
              aria-expanded={openNavGroup === 'validity'}
              onClick={() => setOpenNavGroup(value => value === 'validity' ? '' : 'validity')}
            >
              <PackageCheck size={17} />
              <span>Gestão de Validade</span>
              <ChevronDown className="nav-group-chevron" size={16} />
            </button>
            {openNavGroup === 'validity' && (
              <div className="nav-submenu">
                <NavItem icon={<Activity />} label="Painel de validades" active={page === 'validity'} onClick={() => nav('validity')} />
                <NavItem icon={<Plus />} label="Cadastrar lote" active={page === 'validity-register'} onClick={() => nav('validity-register')} />
                <NavItem icon={<History />} label="Histórico de movimentações" active={page === 'validity-history'} onClick={() => nav('validity-history')} />
                {pharmacist && <NavItem icon={<Settings2 />} label="Configurações de alertas" active={page === 'validity-settings'} onClick={() => nav('validity-settings')} />}
              </div>
            )}
          </div>
          {pharmacist && (
            <div className="nav-group">
              <button
                type="button"
                className={`nav-group-toggle ${openNavGroup === 'management' ? 'expanded' : ''} ${['auditoria-farmaceutica','audit','settings','users'].includes(page) ? 'section-active' : ''}`}
                aria-expanded={openNavGroup === 'management'}
                onClick={() => setOpenNavGroup(value => value === 'management' ? '' : 'management')}
              >
                <Settings2 size={17} />
                <span>Gestão</span>
                <ChevronDown className="nav-group-chevron" size={16} />
              </button>
              {openNavGroup === 'management' && (
                <div className="nav-submenu">
                  <button
                    type="button"
                    className={`nav-group-toggle audit-nav-toggle ${auditSubmenuOpen ? 'expanded' : ''} ${['auditoria-farmaceutica','auditoria-config','auditoria-dashboard','auditoria-historico'].includes(page) ? 'section-active' : ''}`}
                    aria-expanded={auditSubmenuOpen}
                    onClick={() => setAuditSubmenuOpen(value => !value)}
                  >
                    <ClipboardList size={16} />
                    <span>Auditoria Farmacêutica</span>
                    <ChevronDown className="nav-group-chevron" size={15} />
                  </button>
                  {auditSubmenuOpen && (
                    <div className="nav-nested">
                      <NavItem icon={<Settings2 />} label="Configuração da auditoria" active={['auditoria-farmaceutica','auditoria-config'].includes(page)} onClick={() => nav('auditoria-config')} />
                      <NavItem icon={<Activity />} label="Dashboard" active={page === 'auditoria-dashboard'} onClick={() => nav('auditoria-dashboard')} />
                      <NavItem icon={<History />} label="Histórico" active={page === 'auditoria-historico'} onClick={() => nav('auditoria-historico')} />
                    </div>
                  )}
                  <NavItem icon={<ShieldCheck />} label="Auditoria" active={page === 'audit'} onClick={() => nav('audit')} />
                  <NavItem icon={<Settings2 />} label="Gestão de perguntas" active={page === 'settings'} onClick={() => nav('settings')} />
                  <NavItem icon={<Users />} label="Usuários e acessos" active={page === 'users'} onClick={() => nav('users')} />
                  {admin && !isOfflineMode() && <NavItem icon={<ShieldCheck />} label="Backup do WITAFARMA" active={page === 'backup'} onClick={() => nav('backup')} />}
                </div>
              )}
            </div>
          )}
        </nav>
        <div className="sidebar-bottom">
          <div className="user-mini">
            <div className="avatar">{(current.name || 'U').slice(0, 1).toUpperCase()}</div>
            <div>
              <b>{current.name}</b>
              <small>{roleLabel(current.role)}</small>
            </div>
            <button className="icon-btn" title="Sair" onClick={logoutSession}>
              <LogOut size={17} />
            </button>
          </div>
          <div className="cloud-status">
            <span
              className="status-dot"
              style={
                cloudConnected
                  ? { background: '#27a677', boxShadow: '0 0 0 4px #27a67724' }
                  : undefined
              }
            />
            <span>
              <b>{cloudConnected ? 'Nuvem ativa' : 'Protótipo'}</b>
              <small>{cloudLabel}</small>
            </span>
          </div>
          {uiPreferences.navigation === 'top' && (
            <div className="top-layout-tools">
              <div className="appearance-settings" ref={appearanceRef}>
                <button className="icon-btn appearance-trigger" type="button" title="Configurações de aparência" aria-label="Configurações de aparência" aria-expanded={appearanceMenuOpen} onClick={() => setAppearanceMenuOpen(value => !value)}>
                  <Cog size={18} />
                </button>
                {appearanceMenuOpen && (
                  <div className="appearance-menu">
                    <b>Configurações de aparência</b>
                    <button className="layout-switch btn secondary" type="button" onClick={() => { updateUiPreferences({ navigation: 'side' }); setAppearanceMenuOpen(false); }}>
                      <Menu size={14} /> Usar menu lateral
                    </button>
                    <div className="appearance-controls">
                      <button type="button" disabled={(uiPreferences.textScale || 100) <= 85} onClick={() => updateUiPreferences({ textScale: Math.max(85, (uiPreferences.textScale || 100) - 5) })}>A−</button>
                      <strong>{uiPreferences.textScale || 100}%</strong>
                      <button type="button" disabled={(uiPreferences.textScale || 100) >= 125} onClick={() => updateUiPreferences({ textScale: Math.min(125, (uiPreferences.textScale || 100) + 5) })}>A+</button>
                    </div>
                    <small>Ajusta o tamanho das letras do conteúdo.</small>
                    <button className="appearance-reset" type="button" onClick={() => updateUiPreferences({ textScale: 100 })}>Restaurar tamanho padrão</button>
                  </div>
                )}
              </div>
              <div className="top-layout-user">
                <div className="avatar">{(current.name || 'U').slice(0, 1).toUpperCase()}</div>
                <span title={current.name}>{current.name}</span>
              </div>
              <button className="icon-btn top-layout-logout" title="Sair" aria-label="Sair" onClick={logoutSession}>
                <LogOut size={17} />
              </button>
            </div>
          )}
        </div>
      </aside>
      {mobile && <div className="scrim" onClick={() => setMobile(false)} />}
      <main className="main">
        <header className="topbar">
          <button className="icon-btn menu-toggle" onClick={() => setMobile(true)}>
            <Menu />
          </button>
          <div className="breadcrumb">
            {APP_NAME} <ChevronRight size={14} />
            <b>{pageTitle(page, composerKind)}</b>
          </div>
          <div className="top-right">
            <span className="prototype-pill">
              {isOfflineMode() ? 'CONSULTA OFFLINE' : cloudConnected ? 'SUPABASE CONECTADO' : 'AMBIENTE DE TESTE'}
            </span>
            {uiPreferences.navigation === 'side' && (
              <>
                <div className="appearance-settings" ref={appearanceRef}>
                  <button className="icon-btn appearance-trigger" type="button" title="Configurações de aparência" aria-label="Configurações de aparência" aria-expanded={appearanceMenuOpen} onClick={() => setAppearanceMenuOpen(value => !value)}>
                    <Cog size={18} />
                  </button>
                  {appearanceMenuOpen && (
                    <div className="appearance-menu">
                      <b>Configurações de aparência</b>
                      <button className="layout-switch btn secondary" type="button" onClick={() => { updateUiPreferences({ navigation: 'top' }); setAppearanceMenuOpen(false); }}>
                        <Menu size={14} /> Usar menu superior
                      </button>
                      <div className="appearance-controls">
                        <button type="button" disabled={(uiPreferences.textScale || 100) <= 85} onClick={() => updateUiPreferences({ textScale: Math.max(85, (uiPreferences.textScale || 100) - 5) })}>A−</button>
                        <strong>{uiPreferences.textScale || 100}%</strong>
                        <button type="button" disabled={(uiPreferences.textScale || 100) >= 125} onClick={() => updateUiPreferences({ textScale: Math.min(125, (uiPreferences.textScale || 100) + 5) })}>A+</button>
                      </div>
                      <small>Ajusta o tamanho das letras do conteúdo.</small>
                      <button className="appearance-reset" type="button" onClick={() => updateUiPreferences({ textScale: 100 })}>Restaurar tamanho padrão</button>
                    </div>
                  )}
                </div>
              </>
            )}
                        {uiPreferences.navigation === 'side' && (
              <>
                <button
                  className="btn secondary layout-switch"
                  title="Alternar posição do menu"
                  onClick={() => updateUiPreferences({ navigation: 'top' })}
                >
                  <Menu size={14} /> Menu superior
                </button>
                <div className="avatar">{(current.name || 'U').slice(0, 1).toUpperCase()}</div>
                <span className="top-user">{current.name}</span>
                <button className="btn unit-switch-top" onClick={() => setSession(v => ({ ...v, unit: null }))}>
                  <Activity size={14} /> Trocar unidade
                </button>
                <button className="btn secondary top-logout" onClick={logoutSession}>
                  <LogOut size={15} /> Sair
                </button>
              </>
            )}
          </div>
        </header>
        <div className="content" style={{ zoom: (uiPreferences.textScale || 100) / 100 }}>
          {getUpcomingBirthdayReminders(users).map(person => {
            const dismissalKey = today() + '-' + (current?.id || 'guest') + '-' + person.id;
            if (dismissedBirthdayAlerts[dismissalKey]) return null;
            if (person.kind === 'today' && current?.id === person.id) {
              return (
                <section key={person.id} className="birthday-celebration" role="status">
                  <button className="birthday-dismiss" type="button" title="Fechar aviso" aria-label="Fechar aviso de aniversário" onClick={() => dismissBirthdayAlert(person)}>
                    <X size={18} />
                  </button>
                  <div className="birthday-celebration-icon" aria-hidden="true">🎉🎂</div>
                  <div className="birthday-celebration-copy">
                    <span className="birthday-kicker">UM DIA ESPECIAL NO WITAFARMA</span>
                    <h2>Hoje é seu aniversário, {person.name}!</h2>
                    <p>Parabéns pelo seu aniversário! Que Deus abençoe sua vida, ilumine seus caminhos e que este novo ciclo seja repleto de saúde, paz, alegrias e realizações.</p>
                    <strong>Com carinho, equipe WITAFARMA ❤️</strong>
                    <button className="birthday-confirm" type="button" onClick={() => dismissBirthdayAlert(person)}>Ok, obrigado!</button>
                  </div>
                </section>
              );
            }
            if (person.kind === 'today') {
              return (
                <div key={person.id} className="birthday-today-notice" role="status">
                  <span aria-hidden="true">🎂</span>
                  <strong>Hoje é aniversário de {person.name}!</strong>
                  <button type="button" title="Dispensar aviso" aria-label={'Dispensar aviso de aniversário de ' + person.name} onClick={() => dismissBirthdayAlert(person)}><X size={16} /></button>
                </div>
              );
            }
            return (
              <div key={person.id} className="birthday-upcoming" role="status">
                <span aria-hidden="true">🎂</span>
                <span>{person.message} <strong>{person.name}</strong>.</span>
                <button type="button" title="Dispensar aviso" aria-label={'Dispensar aviso de aniversário de ' + person.name} onClick={() => dismissBirthdayAlert(person)}><X size={15} /></button>
              </div>
            );
          })}
          <div
            className="current-unit-banner"
            style={{
              borderLeft: '5px solid #1d4ed8',
              background: '#eff6ff',
              boxShadow: '0 2px 8px rgba(29, 78, 216, 0.08)'
            }}
          >
            <span>UNIDADE ATIVA DE LANÇAMENTO</span>
            <strong>{unitLabel(session.unit)}</strong>
            <button onClick={() => setSession(v => ({ ...v, unit: null }))}>Alterar unidade</button>
          </div>
          {lossTabNotice && (
            <div className="notice info compact">
              <Package size={16} />
              <span>{lossTabNotice}</span>
            </div>
          )}
          {page === 'dashboard' && (
            <>
            <Dashboard
              stats={{
                today: unitRecords.filter(r => r.date === today()).length,
                drafts: unitRecords.filter(r => r.status === 'draft').length,
                pending: unitRecords.filter(r => r.status === 'pending').length,
                received: unitRecords.filter(r => r.status === 'received').length
              }}
              records={unitRecords}
              alerts={visibleAlerts}
              pharmacist={pharmacist}
              currentUser={current}
              users={users}
              notices={notices}
              onCreateNotice={createNotice}
              onConfirmNotice={confirmNoticeRead}
              onCloseNotice={closeNotice}
              unreadThreads={unreadThreads}
              pendingLossCounts={pendingLossCounts}
              pendingLossCountsFresh={lossCountsFresh}
              lossCountsChecked={lossCountsChecked}
              onOpenLossBook={openLossBookInOwnTab}
              onMessages={() => nav('messages')}
              onDismissAlert={dismissAlert}
              onNew={() => nav('new', 'standard')}
              onContinue={r => {
                setSelected(r);
                setComposerKind(r?.passageKind === 'pharmacist' ? 'pharmacist' : 'standard');
                setPage('edit');
              }}
              onOpen={open}
            />
            <ValidityAlertsPanel
              currentUser={current}
              activeUnit={session.unit}
              onOpenModule={() => nav('validity')}
            />
            </>
          )}
          {(page === 'new' || page === 'edit') && (
            <PassageWizard
              key={`${selected?.id || 'new'}-${
                page === 'edit'
                  ? selected?.passageKind || 'standard'
                  : composerKind
              }`}
              user={current}
              unit={session.unit}
              isPharmacist={pharmacist}
              uiPreferences={uiPreferences}
              onUiPreferenceChange={updateUiPreferences}
              passageKind={
                page === 'edit'
                  ? selected?.passageKind || 'standard'
                  : composerKind
              }
              sections={sections}
              questions={questions}
              initialData={page === 'edit' ? selected : null}
              onAutoSave={autoSaveRecord}
              onCancel={() => nav('dashboard')}
              onSave={r => {
                if (page === 'edit') {
                  updateRecord(r.id, r);
                  open(r);
                } else {
                  setRecords(o => [r, ...o]);
                  syncPassage(r);
                  open(r);
                }
              }}
            />
          )}
          {page === 'drafts' && (
            <RecordList
              title="Continuar passagem de plantão"
              description="Continue o preenchimento de uma passagem salva anteriormente."
              records={unitRecords.filter(
                r => r.status === 'draft' && (r.createdById === current.id || pharmacist)
              )}
              onOpen={open}
              currentUser={current}
              isAdmin={admin}
              onDelete={deletePassage}
              empty="Nenhuma passagem em andamento."
            />
          )}
          {page === 'inbox' && (
            <RecordList
              title="Aguardando recebimento"
              description="Leia o resumo antes de confirmar o recebimento do plantão."
              records={unitRecords.filter(r => r.status === 'pending')}
              onOpen={open}
              empty="Não há passagens aguardando recebimento."
            />
          )}
          {page === 'history' && (
            <RecordList
              title="Histórico de passagens"
              description="Consulte passagens em andamento, enviadas e recebidas. Como admin, você pode excluir uma específica ou resetar todas após a homologação."
              records={unitRecords}
              onOpen={open}
              searchable
              isAdmin={admin}
              currentUser={current}
              onDelete={deletePassage}
              onResetPassages={resetPassagesOnly}
            />
          )}
          {page === 'messages' && (
            <MessagesPage
              current={current}
              users={users}
              messages={visibleThreads}
              allMessages={messages}
              setMessages={persistMessages}
            />
          )}
          {page === 'notice-archive' && (
            <ArchivedNoticesPage
              notices={notices}
              users={users}
              currentUser={current}
              isAdmin={admin}
              isPharmacist={current?.role === 'pharmacist' || current?.role === 'farmaceutico'}
              onDeleteOne={deleteArchivedNotice}
              onDeleteAll={deleteAllArchivedNotices}
            />
          )}
          {page === 'detail' && selected && (
            <Detail
              record={unitRecords.find(r => r.id === selected.id) || selected}
              current={current}
              uiPreferences={uiPreferences}
              onUiPreferenceChange={updateUiPreferences}
              sections={sections}
              questions={questions}
              onBack={() => nav('history')}
              onUpdate={updateRecord}
              onContinue={() => {
                const target = records.find(x => x.id === selected.id) || selected;
                setSelected(target);
                setComposerKind(target?.passageKind === 'pharmacist' ? 'pharmacist' : 'standard');
                setPage('edit');
              }}
            />
          )}
          {page === 'conferencia-mensal' && <ConferenciaMensal currentUser={current} users={users} onConferenceSubmitted={createConferenceNotice} />}
          {String(page).startsWith('validity') && (
            <ValidityManagement
              currentUser={current}
              activeUnit={session.unit}
              view={page === 'validity-register' ? 'register' : page === 'validity-history' ? 'history' : page === 'validity-settings' ? 'settings' : 'dashboard'}
              onNavigate={target => nav(target)}
            />
          )}
          {page === 'settings' && pharmacist && (
            <Settings
              sections={sections}
              setSections={persistSections}
              questions={questions}
              setQuestions={persistQuestions}
              cloudConnected={cloudConnected}
            />
          )}
          {page === 'backup' && admin && !isOfflineMode() && <BackupCenter currentUser={current} />}
          {page === 'losses-offline' && isOfflineMode() && <OfflineLossBook />}
          {page === 'users' && pharmacist && (
            <UsersPage users={users} setUsers={persistUsers} current={current} />
          )}
          {['auditoria-farmaceutica','auditoria-config','auditoria-dashboard','auditoria-historico'].includes(page) && pharmacist && (
            <AuditoriaFarmaceutica
              key={page}
              currentUser={current}
              initialTab={page === 'auditoria-dashboard' ? 'dashboard' : page === 'auditoria-historico' ? 'history' : 'modalities'}
            />
          )}
          {page === 'iniciar-auditoria' && pharmacist && <AuditoriaFarmaceutica currentUser={current} mode="start" onBack={() => nav('auditoria-config')} />}
          {page === 'audit' && pharmacist && (
            <Audit
              records={unitRecords}
              events={auditEvents}
              onOpen={open}
              isAdmin={admin}
              onResetPassages={resetPassagesOnly}
              onResetAudit={resetAuditOnly}
              onResetNotices={resetNoticesBoard}
              onResetHomologation={resetHomologationData}
            />
          )}
        </div>
        <footer className="footer">
          {APP_NAME} &amp; Caderno de Perdas · {APP_SUBTITLE} ·{' '}
          <strong>Desenvolvido por Walmen Teodoro</strong>{' '}
          <span>
            {cloudConnected
              ? 'Sincronizado com Supabase.'
              : 'Atualização via novo instalador executável.'}
          </span>
        </footer>
      </main>
    </div>
  );
}

function pageTitle(p, kind = 'standard') {
  if (p === 'new' && kind === 'pharmacist') {
    return 'Nova Passagem de Plantão Farmacêutica';
  }
  return (
    {
      dashboard: 'Visão geral',
      new: 'Passagem de Plantão',
      edit: 'Continuar passagem de plantão',
      drafts: 'Continuar passagem de plantão',
      inbox: 'Receber plantão',
      history: 'Histórico',
      messages: 'Mensagens',
      'notice-archive': 'Avisos Arquivados',
      'conferencia-mensal': 'Conferência Semanal — Centro Cirúrgico',
      detail: 'Detalhes da passagem',
      settings: 'Gestão de perguntas',
      users: 'Usuários e acessos',
      backup: 'Backup do WITAFARMA',
      'losses-offline': 'Caderno de Perdas',
      audit: 'Auditoria',
      'auditoria-farmaceutica': 'Configuração da auditoria',
      'auditoria-config': 'Configuração da auditoria',
      'auditoria-dashboard': 'Dashboard da Auditoria Farmacêutica',
      'auditoria-historico': 'Histórico da Auditoria Farmacêutica',
      'iniciar-auditoria': 'Iniciar auditoria',
      validity: 'Painel de validades',
      'validity-register': 'Cadastrar lote',
      'validity-history': 'Histórico de movimentações',
      'validity-settings': 'Configurações de alertas'
    }[p] || 'Sistema'
  );
}

function NavItem({ icon, label, active, onClick }) {
  return (
    <button className={`nav-item ${active ? 'active' : ''}`} onClick={onClick}>
      {icon}
      <span>{label}</span>
      {active && <i />}
    </button>
  );
}

function Heading({ eyebrow, title, description, action }) {
  return (
    <div className="page-heading">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </div>
  );
}

function UnitSelector({ user, onSelect, onLogout }) {
  const firstName = (user?.name || 'Usuário').split(' ')[0];
  return (
    <div className="unit-select-screen">
      <div className="unit-select-card">
        <div className="login-brand">
          <div className="brand-mark">
            <BrandMark size={26} />
          </div>
          <div>
            <b>{APP_NAME}</b>
            <small>{APP_SUBTITLE}</small>
          </div>
        </div>
        <div className="eyebrow">SELECIONE SEU LOCAL DE TRABALHO</div>
        <h1>Bom trabalho, {firstName}.</h1>
        <p>Escolha a farmácia para acessar as passagens e conferências daquela unidade.</p>
        <div className="unit-choice-grid">
          {UNITS.map(u => (
            <button key={u.value} className="unit-choice" onClick={() => onSelect(u.value)}>
              <span className="unit-choice-icon">
                <PackageCheck size={25} />
              </span>
              <b>{u.label}</b>
              <small>Acessar esta unidade</small>
              <ChevronRight size={19} />
            </button>
          ))}
        </div>
        <button className="unit-logout" onClick={onLogout}>
          <LogOut size={15} /> Sair da conta
        </button>
      </div>
    </div>
  );
}

function Login({ users, onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const submit = e => {
    e.preventDefault();
    const list = Array.isArray(users) && users.length ? users : defaultUsers;
    const u = list.find(
      x =>
        String(x.username || '').toLowerCase() === username.trim().toLowerCase() &&
        x.password === password &&
        x.active !== false
    );
    if (!u) {
      setError('Usuário ou senha inválidos, ou usuário inativo.');
      return;
    }
    setError('');
    onLogin(u);
  };

  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="login-brand">
          <div className="brand-mark">
            <BrandMark size={25} />
          </div>
          <div>
            <b>{APP_NAME}</b>
            <small>{APP_SUBTITLE}</small>
          </div>
        </div>
        <div className="eyebrow">ACESSO AO SISTEMA</div>
        <h1>Bem-vindo</h1>
        <p>Entre com seu usuário e senha individuais no {APP_NAME}.</p>
        <form onSubmit={submit}>
          <Field label="Usuário">
            <input
              autoFocus
              value={username}
              onChange={e => setUsername(e.target.value)}
              placeholder="Seu usuário"
              required
            />
          </Field>
          <Field label="Senha">
            <input
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder="Sua senha"
              required
            />
          </Field>
          {error && <div className="error-msg">{error}</div>}
          <button className="btn primary full">
            <LockKeyhole size={17} /> Entrar
          </button>
        </form>

        <div className="security-note">
          <ShieldCheck size={16} /> Dados sincronizados com o Supabase do projeto e espelhados
          localmente no navegador.
        </div>
      </div>
    </div>
  );
}

function ForcePasswordChange({ user, onConfirm, onLogout }) {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = e => {
    e.preventDefault();
    if (newPassword.length < 6) {
      setError('A nova senha deve ter pelo menos 6 caracteres.');
      return;
    }
    if (newPassword === UNIVERSAL_RESET_PASSWORD) {
      setError('Escolha uma senha diferente da senha universal.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('A confirmação da senha não confere. Digite novamente.');
      return;
    }
    setError('');
    onConfirm(newPassword);
  };

  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="login-brand">
          <div className="brand-mark">
            <KeyRound size={25} />
          </div>
          <div>
            <b>{APP_NAME}</b>
            <small>{APP_SUBTITLE}</small>
          </div>
        </div>
        <div className="eyebrow">TROCA OBRIGATÓRIA DE SENHA</div>
        <h1>Defina sua nova senha</h1>
        <p>
          Olá, <b>{user.name}</b> (@{user.username}). Você entrou com a senha universal e precisa
          cadastrar sua senha pessoal em duas etapas para continuar.
        </p>
        <form onSubmit={handleSubmit}>
          <Field label="Etapa 1 — Nova senha">
            <input
              type="password"
              autoFocus
              value={newPassword}
              onChange={e => setNewPassword(e.target.value)}
              placeholder="Mínimo de 6 caracteres"
              required
            />
          </Field>
          <Field label="Etapa 2 — Confirme a nova senha">
            <input
              type="password"
              value={confirmPassword}
              onChange={e => setConfirmPassword(e.target.value)}
              placeholder="Repita a nova senha"
              required
            />
          </Field>
          {error && <div className="error-msg">{error}</div>}
          <button className="btn primary full">
            <CheckCircle2 size={17} /> Salvar nova senha e continuar
          </button>
        </form>
        <button className="unit-logout" type="button" onClick={onLogout}>
          <LogOut size={15} /> Sair sem alterar
        </button>
      </div>
    </div>
  );
}

function Field({ label, children, wide }) {
  return (
    <label className={`field ${wide ? 'wide' : ''}`}>
      <span>{label}</span>
      {children}
    </label>
  );
}

function NoticeBoard({
  notices = [],
  users = [],
  currentUser,
  pharmacist,
  onCreateNotice,
  onConfirmNotice,
  onCloseNotice
}) {
  const [composerOpen, setComposerOpen] = useState(false);
  const [expandedPublished, setExpandedPublished] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState('aux');

  const canPublish = Boolean(
    pharmacist ||
      currentUser?.role === 'admin' ||
      currentUser?.role === 'farmaceutico'
  );

  const activeNotices = [...notices]
    .filter(n => n.active !== false)
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

  const isTargetUser = notice => {
    if (!currentUser || currentUser.active === false) return false;
    if (notice.audience === 'aux') return isAuxRole(currentUser.role);
    if (notice.audience === 'pharmacists') return isPharmacistOrAdminRole(currentUser.role);
    return true;
  };

  const hasReadNotice = notice =>
    Boolean(currentUser?.id && (notice.readBy || []).some(r => r.userId === currentUser.id));

  const formatDateTime = iso => {
    if (!iso) return '—';
    return new Date(iso).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const myRelevantNotices = activeNotices.filter(isTargetUser);
  const myUnreadNotices = myRelevantNotices.filter(n => !hasReadNotice(n));
  const myReadNotices = myRelevantNotices.filter(n => hasReadNotice(n));
  const trackingNotices = activeNotices.filter(n => !hasReadNotice(n));

  const getAudienceReport = notice => {
    const targetUsers = users.filter(u => {
      if (u.active === false) return false;
      if (notice.audience === 'aux') return isAuxRole(u.role);
      return true;
    });

    const isNoticeAuthor = Boolean(currentUser?.id && notice.authorId === currentUser.id);

    if (!isNoticeAuthor) {
      return { readList: [], pendingList: [], total: targetUsers.length };
    }

    const readMap = new Map((notice.readBy || []).map(r => [r.userId, r]));
    const readList = [];
    const pendingList = [];

    targetUsers.forEach(u => {
      const entry = readMap.get(u.id);
      if (entry) {
        readList.push({ id: u.id, name: u.name, role: roleLabel(u.role), readAt: entry.readAt });
      } else {
        pendingList.push({ id: u.id, name: u.name, role: roleLabel(u.role) });
      }
    });

    return { readList, pendingList, total: targetUsers.length };
  };

  const handlePublish = async e => {
    e.preventDefault();
    if (!canPublish || !title.trim() || !body.trim()) return;
    await onCreateNotice({ title, body, audience });
    setTitle('');
    setBody('');
    setAudience('aux');
    setComposerOpen(false);
  };

  return (
    <div className="notice-board-wrapper">
      {(canPublish || myReadNotices.length > 0) && (
        <div
          className="notice-toolbar"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '8px'
          }}
        >
          {canPublish && (
            <button
              type="button"
              className="btn danger-outline"
              onClick={() => setComposerOpen(v => !v)}
            >
              <CircleAlert size={16} />{' '}
              {composerOpen ? 'Fechar novo aviso' : 'Publicar aviso no Quadro'}
            </button>
          )}
          {myReadNotices.length > 0 && (
            <button
              type="button"
              className="btn ghost notice-read-toggle"
              style={{
                fontSize: '12px',
                padding: '5px 10px',
                minHeight: 'unset',
                lineHeight: 1.2
              }}
              onClick={() => setExpandedPublished(v => !v)}
            >
              <CheckCircle2 size={13} />{' '}
              {expandedPublished
                ? 'Ocultar avisos já publicados'
                : `Ver avisos já publicados (${myReadNotices.length})`}
            </button>
          )}
        </div>
      )}

      {expandedPublished && myReadNotices.length > 0 && (
        <section
          className="read-notices-box"
          style={{ padding: '10px 14px', fontSize: '13px' }}
        >
          <b style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Avisos já publicados e lidos ({myReadNotices.length})
          </b>
          {myReadNotices.map(n => {
            const myEntry = (n.readBy || []).find(r => r.userId === currentUser?.id);
            return (
              <div
                className="read-notice-item"
                key={n.id}
                style={{ padding: '8px 0', borderBottom: '1px solid #e2e8f0' }}
              >
                <div>
                  <strong style={{ fontSize: '13px' }}>{n.title}</strong>
                  <p style={{ margin: '2px 0 0', fontSize: '12.5px' }}>{n.body}</p>
                </div>
                <small style={{ fontSize: '11.5px' }}>
                  Lido em {formatDateTime(myEntry?.readAt)} · Emitido por {n.authorName}
                </small>
              </div>
            );
          })}
        </section>
      )}

      {canPublish && composerOpen && (
        <form className="notice-composer" onSubmit={handlePublish}>
          <div className="notice-composer-head">
            <b>Novo Aviso Oficial — Quadro de Avisos</b>
            <span>Aparece em destaque vermelho na Visão Geral até a confirmação de leitura.</span>
          </div>
          <div className="notice-composer-grid">
            <label>
              Público-alvo
              <select value={audience} onChange={e => setAudience(e.target.value)}>
                <option value="aux">Somente Auxiliares (todos os turnos)</option>
                <option value="all">Geral — Todos os usuários ativos</option>
              </select>
            </label>
            <label>
              Título do aviso
              <input
                type="text"
                placeholder="Ex.: Conferência obrigatória de geladeira no plantão"
                value={title}
                onChange={e => setTitle(e.target.value)}
                required
              />
            </label>
          </div>
          <label>
            Mensagem do aviso
            <textarea
              rows={3}
              placeholder="Escreva o comunicado de forma clara e objetiva..."
              value={body}
              onChange={e => setBody(e.target.value)}
              required
            />
          </label>
          <div className="notice-composer-actions">
            <button type="button" className="btn secondary" onClick={() => setComposerOpen(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn danger">
              Publicar aviso agora
            </button>
          </div>
        </form>
      )}

      {myUnreadNotices.map(notice => (
        <section className="critical-notice-banner" key={notice.id} role="alert">
          <div className="critical-notice-header">
            <span className="critical-notice-badge">
              <CircleAlert size={22} /> AVISO OBRIGATÓRIO ·{' '}
              {notice.audience === 'aux' ? 'PARA AUXILIARES' : 'GERAL'}
            </span>
            <small>
              Emitido por <b>{notice.authorName}</b> ({notice.authorRole}) em{' '}
              {formatDateTime(notice.createdAt)}
            </small>
          </div>

          <h2 className="critical-notice-title">{notice.title}</h2>
          <p className="critical-notice-body">{notice.body}</p>

          <div className="critical-notice-footer">
            <span>Clique ao lado para registrar que você leu e está ciente deste comunicado.</span>
            <button
              type="button"
              className="btn confirm-read-btn"
              onClick={() => onConfirmNotice(notice.id)}
            >
              <CheckCircle2 size={18} /> Confirmar leitura
            </button>
          </div>
        </section>
      ))}

      {pharmacist && trackingNotices.length > 0 && (
        <section className="notice-tracking-panel">
          <div className="notice-tracking-head">
            <b>Acompanhamento do Quadro de Avisos (Leituras &amp; Pendências)</b>
            <span>{trackingNotices.length} aviso(s) pendente(s) para você</span>
          </div>

          {trackingNotices.map(notice => {
            const { readList, pendingList, total } = getAudienceReport(notice);
            const isAuthor = notice.authorId === currentUser?.id;
            return (
              <div className="notice-tracking-card" key={notice.id}>
                <div className="notice-tracking-top">
                  <div>
                    <span className="notice-pill">
                      {notice.audience === 'aux' ? 'Público: Auxiliares' : 'Público: Todos'}
                    </span>
                    <strong>{notice.title}</strong>
                    <small>
                      Por {notice.authorName} em {formatDateTime(notice.createdAt)}
                      {isAuthor && (
                        <>
                          {' '}
                          · <b>{readList.length}/{total}</b> confirmaram leitura
                        </>
                      )}
                    </small>
                  </div>
                  <div className="action-group">
                    {isTargetUser(notice) && (
                      <button
                        type="button"
                        className="btn primary"
                        onClick={() => onConfirmNotice(notice.id)}
                      >
                        <CheckCircle2 size={15} /> Lido
                      </button>
                    )}
                    {isAuthor && (
                      <button
                        type="button"
                        className="btn secondary"
                        onClick={() => onCloseNotice(notice.id)}
                      >
                        Encerrar aviso
                      </button>
                    )}
                  </div>
                </div>

                {isAuthor && (
                  <div className="notice-tracking-columns">
                    <div className="notice-col read">
                      <b>Já leram ({readList.length})</b>
                      {readList.length === 0 ? (
                        <span className="muted">Ninguém confirmou leitura ainda.</span>
                      ) : (
                        <ul>
                          {readList.map(r => (
                            <li key={r.id}>
                              <span>{r.name}</span>
                              <small>{formatDateTime(r.readAt)}</small>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="notice-col pending">
                      <b>Faltam ler ({pendingList.length})</b>
                      {pendingList.length === 0 ? (
                        <span className="ok-all">Todos já confirmaram leitura!</span>
                      ) : (
                        <ul>
                          {pendingList.map(p => (
                            <li key={p.id}>
                              <span>{p.name}</span>
                              <small>{p.role}</small>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
function ArchivedNoticesPage({
  notices = [],
  users = [],
  currentUser,
  isAdmin = false,
  isPharmacist = false,
  onDeleteOne,
  onDeleteAll
}) {
  const [query, setQuery] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const archived = notices
    .filter(n => n.archived || n.archivedAt || (n.active === false && n.closedAt))
    .sort((a, b) => String(b.archivedAt || b.closedAt || b.createdAt || '').localeCompare(String(a.archivedAt || a.closedAt || a.createdAt || '')));
  const normalizedQuery = query.trim().toLocaleLowerCase('pt-BR');
  const filtered = archived.filter(n => {
    const haystack = [n.title, n.body, n.authorName, n.audience === 'aux' ? 'auxiliares' : 'geral']
      .filter(Boolean).join(' ').toLocaleLowerCase('pt-BR');
    const publishedDate = String(n.createdAt || '').slice(0, 10);
    return (!normalizedQuery || haystack.includes(normalizedQuery)) &&
      (!dateFrom || publishedDate >= dateFrom) &&
      (!dateTo || publishedDate <= dateTo);
  });
  const selected = filtered.find(n => n.id === selectedId) || null;
  const formatDate = value => value ? new Date(value).toLocaleString('pt-BR') : '—';
  const snapshotFor = notice => {
    if (Array.isArray(notice.targetSnapshot) && notice.targetSnapshot.length) {
      return notice.targetSnapshot.map(person => ({
        id: person.userId,
        name: person.userName,
        role: person.role,
        readAt: person.readAt
      }));
    }
    const readMap = new Map((notice.readBy || []).map(entry => [entry.userId, entry]));
    return users
      .filter(u => u.active !== false && (notice.audience !== 'aux' || isAuxRole(u.role)))
      .map(u => ({
        id: u.id,
        name: u.name,
        role: roleLabel(u.role),
        readAt: readMap.get(u.id)?.readAt || null
      }));
  };
  const deleteOne = notice => {
    if (!isAdmin || !notice) return;
    if (window.confirm(`Excluir definitivamente o aviso “${notice.title || 'Sem título'}” do arquivo?`)) {
      onDeleteOne?.(notice.id);
      if (selectedId === notice.id) setSelectedId(null);
    }
  };
  const deleteAll = () => {
    if (!isAdmin || !archived.length) return;
    if (window.confirm(`Confirma excluir definitivamente os ${archived.length} avisos arquivados? Os avisos ativos não serão alterados.`)) {
      onDeleteAll?.();
      setSelectedId(null);
    }
  };

  return (
    <div className="page-stack">
      <Heading
        eyebrow="COMUNICADOS"
        title="Avisos Arquivados"
        description="Consulte comunicados encerrados. Pesquise por título, conteúdo, palavra-chave ou período."
        action={isAdmin && archived.length > 0 ? (
          <button className="btn danger" type="button" onClick={deleteAll}>
            <Trash2 size={15} /> Excluir todos
          </button>
        ) : null}
      />
      <section className="panel" style={{ display: 'grid', gap: 14 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 2fr) repeat(2, minmax(150px, 1fr))', gap: 10 }}>
          <label style={{ display: 'grid', gap: 5 }}>
            <span>Pesquisar</span>
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Título, palavra-chave ou conteúdo..." />
          </label>
          <label style={{ display: 'grid', gap: 5 }}>
            <span>De</span>
            <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} />
          </label>
          <label style={{ display: 'grid', gap: 5 }}>
            <span>Até</span>
            <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} />
          </label>
        </div>
        <div className="muted" style={{ fontSize: 13 }}>
          {filtered.length} de {archived.length} aviso(s) encontrado(s). A pesquisa está disponível para todos os perfis.
        </div>
      </section>
      {filtered.length === 0 ? (
        <section className="panel empty-state">
          <FileText size={28} />
          <b>Nenhum aviso arquivado encontrado.</b>
          <span>Quando um aviso for encerrado, ele ficará disponível aqui para consulta.</span>
        </section>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))', gap: 14, alignItems: 'start' }}>
          <section className="panel" style={{ display: 'grid', gap: 8 }}>
            <h2 style={{ marginTop: 0 }}>Comunicados encontrados</h2>
            {filtered.map(notice => (
              <button
                key={notice.id}
                type="button"
                onClick={() => setSelectedId(notice.id)}
                style={{
                  textAlign: 'left', padding: 12, borderRadius: 10,
                  border: selectedId === notice.id ? '2px solid #2563eb' : '1px solid #dbe3ee',
                  background: selectedId === notice.id ? '#eff6ff' : '#fff',
                  cursor: 'pointer', display: 'grid', gap: 5, color: 'inherit'
                }}
              >
                <strong>{notice.title || 'Aviso sem título'}</strong>
                <span style={{ fontSize: 12, color: '#64748b' }}>
                  Publicado em {formatDate(notice.createdAt)} · {notice.audience === 'aux' ? 'Auxiliares' : 'Todos'}
                </span>
                <span style={{ fontSize: 13, color: '#475569' }}>
                  {String(notice.body || '').slice(0, 150)}{String(notice.body || '').length > 150 ? '…' : ''}
                </span>
              </button>
            ))}
          </section>
          {selected && (
            <section className="panel" style={{ display: 'grid', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                <div>
                  <span className="notice-pill">AVISO ARQUIVADO</span>
                  <h2 style={{ margin: '8px 0' }}>{selected.title || 'Aviso sem título'}</h2>
                </div>
                {isAdmin && (
                  <button className="btn danger-outline" type="button" onClick={() => deleteOne(selected)}>
                    <Trash2 size={15} /> Excluir
                  </button>
                )}
              </div>
              <div className="muted" style={{ fontSize: 12, lineHeight: 1.6 }}>
                Publicado por {selected.authorName || '—'} · {formatDate(selected.createdAt)}<br />
                Público-alvo: {selected.audience === 'aux' ? 'Somente auxiliares' : 'Todos os usuários'}<br />
                Encerrado em {formatDate(selected.archivedAt || selected.closedAt)}
              </div>
              <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.65, padding: 14, borderRadius: 9, background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                {selected.body || 'Sem conteúdo.'}
              </div>
              {isPharmacist && (
                <div>
                  <h3>Confirmações de leitura</h3>
                  {(() => {
                    const people = snapshotFor(selected);
                    const read = people.filter(person => person.readAt);
                    const pending = people.filter(person => !person.readAt);
                    return (
                      <>
                        <p className="muted" style={{ fontSize: 13 }}>
                          {read.length} confirmaram · {pending.length} não confirmaram · {people.length} destinatário(s) no encerramento.
                        </p>
                        <div className="notice-tracking-columns">
                          <div className="notice-col read">
                            <b>Visualizaram ({read.length})</b>
                            {read.length ? <ul>{read.map(person => <li key={person.id}><span>{person.name}</span><small>{formatDate(person.readAt)}</small></li>)}</ul> : <span className="muted">Ninguém confirmou.</span>}
                          </div>
                          <div className="notice-col pending">
                            <b>Não visualizaram ({pending.length})</b>
                            {pending.length ? <ul>{pending.map(person => <li key={person.id}><span>{person.name}</span><small>{person.role || 'Destinatário'}</small></li>)}</ul> : <span className="ok-all">Todos confirmaram leitura.</span>}
                          </div>
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function Dashboard({
  stats,
  records,
  alerts,
  pharmacist,
  currentUser,
  users = [],
  notices = [],
  onCreateNotice,
  onConfirmNotice,
  onCloseNotice,
  onDismissAlert,
  onNew,
  onContinue,
  onOpen,
  unreadThreads = [],
  pendingLossCounts = { surgery: 0, central: 0, total: 0 },
  pendingLossCountsFresh = false,
  lossCountsChecked = false,
  onOpenLossBook,
  onMessages
}) {
  const latest = [...records].sort((a, b) =>
    (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '')
  )[0];
  const latestDraft = [...records]
    .filter(r => r.status === 'draft')
    .sort((a, b) =>
      (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '')
    )[0];
  const grouped = UNITS.map(u => ({
    unit: u.value,
    label: u.label,
    alerts: alerts.filter(a => a.unit === u.value)
  }));
  const centralLabel = unitLabel('central');
  const surgeryLabel = 'Farmácia CCO';

  const firstUnread = unreadThreads[0];
  const firstUnreadAuthor = firstUnread
    ? [...(firstUnread.posts || [])].slice(-1)[0]?.authorName || firstUnread.senderName
    : '';

  const lossSummaryText = (() => {
    const parts = [];
    if (pendingLossCounts.central > 0) {
      parts.push(
        `Farmácia Central: ${pendingLossCounts.central} ${
          pendingLossCounts.central === 1 ? 'lançamento' : 'lançamentos'
        }`
      );
    }
    if (pendingLossCounts.surgery > 0) {
      parts.push(
        `Farmácia CCO (Centro Cirúrgico): ${pendingLossCounts.surgery} ${
          pendingLossCounts.surgery === 1 ? 'lançamento' : 'lançamentos'
        }`
      );
    }
    return parts.length
      ? `${parts.join(' · ')} aguardando baixa no Tasy.`
      : `${pendingLossCounts.total} lançamento(s) aguardando baixa no Tasy.`;
  })();

  return (
    <>
      <Heading
        eyebrow="PAINEL DE CONTROLE"
        title="Visão geral"
        description="Acompanhe o andamento das passagens e os alertas."
        action={
          <div className="action-group">
            <button
              className="btn secondary"
              onClick={() => latestDraft && onContinue(latestDraft)}
              disabled={!latestDraft}
            >
              <Pencil size={16} /> Continuar passagem de plantão
            </button>
            <button className="btn primary" onClick={onNew}>
              <Plus size={17} /> Passagem de Plantão
            </button>
          </div>
        }
      />
      <NoticeBoard
        notices={notices}
        users={users}
        currentUser={currentUser}
        pharmacist={pharmacist}
        onCreateNotice={onCreateNotice}
        onConfirmNotice={onConfirmNotice}
        onCloseNotice={onCloseNotice}
      />
      {unreadThreads.length > 0 && (
        <section className="incoming-message-banner" role="status">
          <div className="incoming-message-copy">
            <span className="incoming-message-icon">
              <MessageSquare size={20} />
            </span>
            <div>
              <b>Mensagem de {firstUnreadAuthor}</b>
              <span>
                {unreadThreads.length === 1
                  ? 'Você tem 1 nova mensagem aguardando leitura.'
                  : `Você tem ${unreadThreads.length} novas mensagens aguardando leitura.`}
              </span>
            </div>
          </div>
          <button className="btn primary" onClick={onMessages}>
            Abrir mensagem <ChevronRight size={16} />
          </button>
        </section>
      )}
      {pharmacist && lossCountsChecked && !pendingLossCountsFresh && (
        <section
          className="incoming-message-banner"
          role="status"
          style={{ background: '#fff7ed', borderColor: '#fed7aa' }}
        >
          <div className="incoming-message-copy">
            <span className="incoming-message-icon" style={{ background: '#ffedd5', color: '#9a3412' }}>
              <CircleAlert size={19} />
            </span>
            <div>
              <b>Caderno de Perdas · Situação não confirmada</b>
              <span>Não foi possível atualizar a consulta ao Supabase. O aviso de pendências ficará indisponível até a próxima sincronização, para evitar exibir uma contagem antiga como atual.</span>
            </div>
          </div>
        </section>
      )}
      {pharmacist && pendingLossCountsFresh && pendingLossCounts.total > 0 && (
        <section
          className="incoming-message-banner"
          role="status"
          style={{
            background: '#f8fafc',
            borderColor: '#cbd5e1',
            flexWrap: 'wrap',
            gap: '12px'
          }}
        >
          <div className="incoming-message-copy">
            <span
              className="incoming-message-icon"
              style={{ background: '#e2e8f0', color: '#334155' }}
            >
              <Package size={19} />
            </span>
            <div>
              <b>Caderno de Perdas · Baixa pendente no Tasy</b>
              <span>{lossSummaryText}</span>
            </div>
          </div>
          <div className="action-group" style={{ flexWrap: 'wrap' }}>
            {pendingLossCounts.central > 0 && (
              <button
                type="button"
                className="btn secondary"
                onClick={() =>
                  onOpenLossBook?.({ unit: 'central', tab: 'baixa', focusCode: 'tasy' })
                }
              >
                {centralLabel}: {pendingLossCounts.central}{' '}
                {pendingLossCounts.central === 1 ? 'pendente' : 'pendentes'}
                <ChevronRight size={15} />
              </button>
            )}
            {pendingLossCounts.surgery > 0 && (
              <button
                type="button"
                className="btn secondary"
                onClick={() =>
                  onOpenLossBook?.({ unit: 'surgery', tab: 'baixa', focusCode: 'tasy' })
                }
              >
                {surgeryLabel}: {pendingLossCounts.surgery}{' '}
                {pendingLossCounts.surgery === 1 ? 'pendente' : 'pendentes'}
                <ChevronRight size={15} />
              </button>
            )}
          </div>
        </section>
      )}
      {pharmacist && grouped.some(g => g.alerts.length > 0) && (
        <section className="alert-board alert-board-prominent">
          <div className="alert-board-title">
            <CircleAlert size={25} />
            <div>
              <b>ATENÇÃO FARMACÊUTICO — PROBLEMAS NO ESTOQUE</b>
              <span>Visão consolidada das duas farmácias, sem precisar trocar de unidade.</span>
            </div>
          </div>
          {grouped
            .filter(g => g.alerts.length > 0)
            .map(g => (
              <div className="unit-alert-group" key={g.unit}>
                <div className="unit-alert-heading">
                  <b>{g.label}</b>
                  <span>{`${g.alerts.length} alerta(s)`}</span>
                </div>
                <div className="alert-items">
                  {g.alerts.map(a => (
                    <div className={`stock-alert ${a.kind}`} key={a.key}>
                      <div className="stock-alert-copy">
                        <b>{a.title}</b>
                        <span>{a.message}</span>
                        <small>
                          {a.date} · {a.shift} · {a.by}
                        </small>
                      </div>
                      <button className="btn alert-ack" onClick={() => onDismissAlert(a.key)}>
                        <CheckCircle2 size={16} /> Ciente · fechar aviso
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ))}
        </section>
      )}
      <div className="stats-grid">
        <Stat icon={<ClipboardList />} label="Passagens de hoje" value={stats.today} tone="blue" />
        <Stat icon={<Pencil />} label="Em andamento" value={stats.drafts} tone="purple" />
        <Stat icon={<Clock3 />} label="Aguardando recebimento" value={stats.pending} tone="amber" />
        <Stat icon={<CheckCircle2 />} label="Recebidas" value={stats.received} tone="green" />
      </div>
      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>Última atividade</h2>
            <p>Apenas o registro mais recente. Os demais ficam no Histórico.</p>
          </div>
        </div>
        {latest ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Unidade</th>
                  <th>Turno</th>
                  <th>Pedidos</th>
                  <th>Responsável</th>
                  <th>Situação</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>{dateBR(latest.date)}</td>
                  <td>{unitLabel(latest.unit)}</td>
                  <td>{latest.shift}</td>
                  <td>{latest.orders?.length || 0}</td>
                  <td>{latest.createdBy}</td>
                  <td>
                    <Status status={latest.status} />
                  </td>
                  <td>
                    <button
                      className="text-btn"
                      onClick={() =>
                        latest.status === 'draft' ? onContinue(latest) : onOpen(latest)
                      }
                    >
                      Abrir
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            icon={<FileText />}
            title="Nenhuma passagem registrada"
            text="Comece criando uma nova passagem de plantão."
          />
        )}
      </section>
    </>
  );
}

function Stat({ icon, label, value, tone }) {
  return (
    <div className="stat-card">
      <div className={`stat-icon ${tone}`}>{icon}</div>
      <div>
        <span>{label}</span>
        <strong>{value}</strong>
      </div>
    </div>
  );
}

function Status({ status }) {
  const map = {
    draft: ['Em andamento', 'draft'],
    pending: ['Aguardando recebimento', 'pending'],
    received: ['Recebida', 'done']
  };
  const [label, cls] = map[status] || map.draft;
  return (
    <span className={`status ${cls}`}>
      <i />
      {label}
    </span>
  );
}

function Empty({ icon, title, text }) {
  return (
    <div className="empty">
      {icon}
      <b>{title}</b>
      <span>{text}</span>
    </div>
  );
}

function PassageWizard({
  user,
  unit,
  isPharmacist = false,
  passageKind = 'standard',
  sections = [],
  questions = [],
  requestTypes: propRequestTypes = requestTypes,
  uiPreferences = defaultUiPreferences,
  onUiPreferenceChange,
  onCancel,
  onSave,
  onAutoSave,
  initialData
}) {
  const effectiveKind = initialData?.passageKind || passageKind || 'standard';
  const isPharmacistPassage = effectiveKind === 'pharmacist';
  const [step, setStep] = useState(0);
  const [shift, setShift] = useState(initialData?.shift || 'Diurno');

  const activeSections = isPharmacistPassage
    ? sections.filter(s => s.scope === 'pharmacists').sort((a,b) => Number(a.orderPharmacist ?? 999999) - Number(b.orderPharmacist ?? 999999))
    : sections.filter(s => {
        if (s.scope === 'pharmacists') return false;
        return !s.scope || s.scope === 'both' || s.scope === unit;
      }).sort((a,b) => Number(a[unit === 'central' ? 'orderCentral' : 'orderSurgery'] ?? 999999) - Number(b[unit === 'central' ? 'orderCentral' : 'orderSurgery'] ?? 999999));

  const activeQuestions = questions.filter(q => {
    const normalizedQ = normalizeQuestionItem(q);
    if (isPharmacistPassage) return normalizedQ.audience === 'pharmacist';
    if (normalizedQ.audience === 'pharmacist') return false;
    return !normalizedQ.scope || normalizedQ.scope === 'both' || normalizedQ.scope === unit;
  }).sort((a,b) => {
    const key = isPharmacistPassage ? 'orderPharmacist' : unit === 'central' ? 'orderCentral' : 'orderSurgery';
    return Number(a[key] ?? 999999) - Number(b[key] ?? 999999);
  });

  const [orders, setOrders] = useState(initialData?.orders || []);
  const [orderNumber, setOrderNumber] = useState('');
  const [orderType, setOrderType] = useState(propRequestTypes[0] || 'Medicamento');
  const [editingOrderId, setEditingOrderId] = useState(null);
  const [values, setValues] = useState(initialData?.values || {});
  const [answers, setAnswers] = useState(initialData?.answers || {});
  const [justifications, setJustifications] = useState(initialData?.justifications || {});
  const [comment, setComment] = useState('');
  const [editingCommentId, setEditingCommentId] = useState(null);
  const [comments, setComments] = useState(initialData?.comments || []);
  const [error, setError] = useState('');
  const [saveState, setSaveState] = useState(
    initialData ? 'Rascunho carregado' : 'Aguardando dados para rascunho'
  );
  const [draftId] = useState(() => initialData?.id || uid());
  const hasPersistedOnceRef = useRef(Boolean(initialData?.id));
  const autoSaveFnRef = useRef(onAutoSave);

  useEffect(() => {
    autoSaveFnRef.current = onAutoSave;
  }, [onAutoSave]);

  const buildQuestionSnapshot = useCallback(
    () =>
      activeQuestions.map(q => ({
        questionId: q.id,
        title: q.title,
        audience: q.audience || (isPharmacistPassage ? 'pharmacist' : 'auxiliary'),
        responseType: q.responseType || (q.type === 'text' ? 'text' : 'boolean'),
        formatLabel: questionResponseFormatLabel(q),
        answer: answers[q.id] ?? '',
        justification: justifications[q.id] ?? ''
      })),
    [activeQuestions, answers, justifications, isPharmacistPassage]
  );

  const buildPayload = useCallback(
    (overrides = {}) => {
      const now = stamp();
      const questionSnapshot = overrides.questionSnapshot || buildQuestionSnapshot();
      return {
        ...(initialData || {}),
        id: draftId,
        passageKind: effectiveKind,
        originUnit: initialData?.originUnit || unit,
        originUnitLabel: initialData?.originUnitLabel || unitLabel(unit),
        date: initialData?.date || today(),
        shift,
        unit,
        orders,
        values,
        answers,
        justifications,
        questionSnapshot,
        comments,
        status: 'draft',
        createdBy: initialData?.createdBy || user.name,
        createdById: initialData?.createdById || user.id,
        createdAt: initialData?.createdAt || now,
        updatedAt: now,
        ...overrides
      };
    },
    [
      initialData,
      draftId,
      effectiveKind,
      unit,
      today,
      shift,
      orders,
      values,
      answers,
      justifications,
      buildQuestionSnapshot,
      comments,
      user.name,
      user.id
    ]
  );

  useEffect(() => {
    const hasContent = hasMeaningfulPassageData({ orders, values, answers, comments });

    if (!hasContent && !hasPersistedOnceRef.current) {
      setSaveState('Aguardando dados para rascunho');
      return;
    }

    setSaveState('Salvando...');
    const timer = setTimeout(() => {
      hasPersistedOnceRef.current = true;
      autoSaveFnRef.current?.(buildPayload({ savedAt: stamp() }));
      setSaveState('Salvo automaticamente');
    }, 650);

    return () => clearTimeout(timer);
  }, [shift, orders, values, answers, justifications, comments, buildPayload]);

  const saveOrder = () => {
    if (!orderNumber.trim()) {
      setError('Informe o número do pedido para adicioná-lo.');
      return;
    }
    if (editingOrderId) {
      setOrders(v =>
        v.map(o =>
          o.id === editingOrderId ? { ...o, number: orderNumber.trim(), type: orderType } : o
        )
      );
      setEditingOrderId(null);
    } else {
      setOrders(v => [...v, { id: uid(), number: orderNumber.trim(), type: orderType }]);
    }
    setOrderNumber('');
    setError('');
  };

  const startEditOrder = o => {
    setEditingOrderId(o.id);
    setOrderNumber(o.number);
    setOrderType(o.type);
    setError('');
  };

  const cancelEditOrder = () => {
    setEditingOrderId(null);
    setOrderNumber('');
    setOrderType(propRequestTypes[0] || 'Medicamento');
    setError('');
  };

  const saveDraft = () => {
    if (isPharmacistPassage) {
      setError('');
      hasPersistedOnceRef.current = true;
      onSave(buildPayload({ savedAt: stamp() }));
      return;
    }
    if (!hasMeaningfulPassageData({ orders, values, answers, comments })) {
      setError(
        'Preencha ao menos um pedido, conferência, resposta ou comentário para salvar o rascunho.'
      );
      return;
    }
    if (step === 0 && !orders.length && shift === 'Diurno') {
      setError('Adicione ao menos um pedido para concluir a passagem diurna.');
      return;
    }
    setError('');
    hasPersistedOnceRef.current = true;
    onSave(buildPayload({ savedAt: stamp() }));
  };

  const complete = () => {
    const missing = [];
    activeSections.forEach(s => {
      s.fields.forEach(f => {
        if (isRequired(s, f, shift) && String(values[`${s.id}.${f.id}`] ?? '').trim() === '') {
          missing.push(`${s.title} — ${f.label}`);
        }
      });
    });
    activeQuestions.forEach(q => {
      if (isQuestionRequired(q, shift) && String(answers[q.id] ?? '').trim() === '') {
        missing.push(q.title);
      }
      const justificationRule = getQuestionJustificationRule(q, answers[q.id]);
      if (
        justificationRule?.enabled &&
        justificationRule.required &&
        !String(justifications[q.id] ?? '').trim()
      ) {
        missing.push(`Justificativa: ${q.title}`);
      }
    });
    if (!isPharmacistPassage && shift === 'Diurno' && !orders.length) {
      missing.unshift('Número de pelo menos um pedido');
    }
    if (missing.length) {
      setError(
        `Preencha os campos obrigatórios: ${missing.slice(0, 5).join('; ')}${
          missing.length > 5 ? '…' : ''
        }`
      );
      return;
    }
    setError('');
    const now = stamp();
    onSave(
      buildPayload({
        status: 'pending',
        submittedAt: now,
        questionSnapshot: buildQuestionSnapshot(),
        signature: { userId: user.id, name: user.name, at: now }
      })
    );
  };

  const saveComment = () => {
    if (!comment.trim()) return;
    if (editingCommentId) {
      setComments(v =>
        v.map(c =>
          c.id === editingCommentId ? { ...c, text: comment.trim(), editedAt: stamp() } : c
        )
      );
      setEditingCommentId(null);
    } else {
      setComments(v => [
        ...v,
        { id: uid(), text: comment.trim(), by: user.name, byId: user.id, at: stamp() }
      ]);
    }
    setComment('');
  };

  const startEditComment = c => {
    setEditingCommentId(c.id);
    setComment(c.text);
  };

  const cancelEditComment = () => {
    setEditingCommentId(null);
    setComment('');
  };

  const deleteDraftComment = id => {
    setComments(v => v.filter(c => c.id !== id));
    if (editingCommentId === id) {
      cancelEditComment();
    }
  };

  const handleAdvanceStep = setStepFn => {
    setError('');
    if (!isPharmacistPassage && step === 0 && shift === 'Diurno' && !orders.length) {
      setError('Adicione pelo menos um pedido ou salve como rascunho.');
      return;
    }
    setStepFn(v => v + 1);
  };

  const stepLabels = isPharmacistPassage
    ? ['Identificação', 'Perguntas do Farmacêutico', 'Revisão e assinatura']
    : ['Identificação e Pedido', 'Conferências', 'Revisão e assinatura'];

  return (
    <>
      <Heading
        eyebrow={isPharmacistPassage ? 'PASSAGEM FARMACÊUTICA' : 'PASSAGEM DE PLANTÃO'}
        title={
          isPharmacistPassage
            ? 'Nova Passagem de Plantão Farmacêutica'
            : 'Passagem de Plantão'
        }
        description={
          isPharmacistPassage
            ? 'Fluxo farmacêutico compartilhado entre setores: preencha Identificação e Perguntas do Farmacêutico.'
            : 'Preencha por etapas e salve como rascunho para continuar depois.'
        }
        action={
          <button className="btn secondary" onClick={onCancel}>
            Cancelar
          </button>
        }
      />
      <div
        className="panel"
        style={{
          padding: '14px 18px',
          marginBottom: '16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          borderLeft: '5px solid #1d4ed8',
          background: '#f8fafc'
        }}
      >
        <div>
          <small
            style={{
              display: 'block',
              fontSize: '11px',
              fontWeight: 700,
              letterSpacing: '0.06em',
              color: '#475569'
            }}
          >
            {isPharmacistPassage
              ? 'SETOR DE ORIGEM DO FARMACÊUTICO (COMPARTILHADA ENTRE SETORES)'
              : 'PASSAGEM DE PLANTÃO DA UNIDADE'}
          </small>
          <strong style={{ fontSize: '19px', color: '#0f172a' }}>
            {unitLabel(unit)}
          </strong>
        </div>
        <span
          style={{
            fontSize: '12px',
            fontWeight: 600,
            color: '#1d4ed8',
            background: '#eff6ff',
            padding: '6px 12px',
            borderRadius: '999px'
          }}
        >
          {isPharmacistPassage ? 'Global Farmacêuticos' : 'Turno: ' + shift}
        </span>
      </div>
      <div className="stepper">
        {stepLabels.map((s, i) => (
          <button
            key={s}
            type="button"
            className={step === i ? 'current' : step > i ? 'completed' : ''}
            onClick={() => i < step && setStep(i)}
          >
            <span>{i + 1}</span>
            {s}
          </button>
        ))}
      </div>
      <div className="form-actions wizard-top-actions">
        <span className="autosave-indicator">● {saveState}</span>
        <button
          className="btn secondary"
          type="button"
          onClick={() => (step === 0 ? onCancel() : setStep(v => v - 1))}
        >
          {step === 0 ? 'Cancelar' : 'Voltar'}
        </button>
        <div className="action-group">
          <button className="btn ghost" type="button" onClick={saveDraft}>
            <Save size={16} /> Salvar rascunho
          </button>
          {step < 2 ? (
            <button
              className="btn primary"
              type="button"
              onClick={() => handleAdvanceStep(setStep)}
            >
              Próxima etapa <ChevronRight size={16} />
            </button>
          ) : (
            <button className="btn primary" type="button" onClick={complete}>
              <Send size={16} /> Assinar e enviar passagem
            </button>
          )}
        </div>
      </div>

      {step === 0 && isPharmacistPassage && (
        <section className="panel form-panel">
          <SectionTitle
            n="01"
            title="Identificação"
            desc="Informe a Data e o Turno para avançar para as Perguntas do Farmacêutico."
          />
          <div className="field-grid two">
            <Field label="Data">
              <input value={dateBR(initialData?.date || today())} disabled />
            </Field>
            <Field label="Turno">
              <select value={shift} onChange={e => setShift(e.target.value)}>
                <option>Diurno</option>
                <option>Noturno</option>
              </select>
            </Field>
          </div>
          <div className="helper-text">
            Responsável identificado: <b>{user.name}</b> · Setor de origem: <b>{unitLabel(unit)}</b>{' '}
            (visível e recebível por todos os farmacêuticos).
          </div>
        </section>
      )}

      {step === 0 && !isPharmacistPassage && (
        <section className="panel form-panel">
          <SectionTitle
            n="01"
            title="Identificação e Pedido"
            desc="A data é preenchida automaticamente. O responsável é identificado pelo login."
          />
          <div className="field-grid three">
            <Field label="Data da passagem">
              <input value={dateBR(today())} disabled />
            </Field>
            <Field label="Turno">
              <select value={shift} onChange={e => setShift(e.target.value)}>
                <option>Diurno</option>
                <option>Noturno</option>
              </select>
            </Field>
            <Field label="Responsável">
              <input value={user.name} disabled />
            </Field>
          </div>
          <div className="divider-line" />
          <SectionTitle
            n="02"
            title="Pedidos do plantão"
            desc="Adicione, edite ou remova pedidos antes de concluir a passagem."
          />
          <div className="field-grid three">
            <Field label="Número do pedido">
              <input
                value={orderNumber}
                onChange={e => setOrderNumber(e.target.value)}
                placeholder="Ex.: 123456"
                onKeyDown={e => e.key === 'Enter' && (e.preventDefault(), saveOrder())}
              />
            </Field>
            <Field label="Tipo de pedido">
              <select value={orderType} onChange={e => setOrderType(e.target.value)}>
                {propRequestTypes.map(t => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </Field>
            <div className="field align-end">
              <div className="action-group">
                <button className="btn secondary full" type="button" onClick={saveOrder}>
                  {editingOrderId ? (
                    <>
                      <Check size={16} /> Salvar pedido
                    </>
                  ) : (
                    <>
                      <Plus size={16} /> Adicionar pedido
                    </>
                  )}
                </button>
                {editingOrderId && (
                  <button className="btn ghost" type="button" onClick={cancelEditOrder}>
                    Cancelar
                  </button>
                )}
              </div>
            </div>
          </div>
          {orders.length > 0 && (
            <div className="order-list">
              {orders.map(o => (
                <div className="order-chip" key={o.id}>
                  <span>
                    <b>#{o.number}</b>
                    <small>{o.type}</small>
                  </span>
                  <div className="action-group">
                    <button
                      className="icon-action"
                      title="Editar pedido"
                      type="button"
                      onClick={() => startEditOrder(o)}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      className="icon-action danger"
                      title="Excluir pedido"
                      type="button"
                      onClick={() => {
                        setOrders(v => v.filter(x => x.id !== o.id));
                        if (editingOrderId === o.id) cancelEditOrder();
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {shift === 'Diurno' ? (
            <div className="helper-text">
              No diurno, pelo menos um pedido será obrigatório para concluir a passagem. Você pode
              salvar o registro e preencher as conferências depois.
            </div>
          ) : (
            <div className="helper-text">
              No noturno, pedidos são opcionais. Se houver pedidos, adicione-os acima.
            </div>
          )}
          <div className="divider-line" />
          <SectionTitle
            n="03"
            title="Comentários e avisos do plantão"
            desc="Adicione, edite ou remova observações antes de assinar e enviar a passagem."
          />
          <Field label={editingCommentId ? 'Editar comentário' : 'Novo comentário'} wide>
            <textarea
              rows="3"
              value={comment}
              onChange={e => setComment(e.target.value)}
              placeholder="Ex.: medicamento aguardando reposição, intercorrência ou orientação para o próximo turno..."
            />
          </Field>
          <div className="action-group">
            <button
              className="btn secondary"
              type="button"
              onClick={saveComment}
              disabled={!comment.trim()}
            >
              {editingCommentId ? (
                <>
                  <Check size={16} /> Salvar edição
                </>
              ) : (
                <>
                  <Plus size={16} /> Adicionar comentário
                </>
              )}
            </button>
            {editingCommentId && (
              <button className="btn ghost" type="button" onClick={cancelEditComment}>
                Cancelar
              </button>
            )}
          </div>
          {comments.length > 0 && (
            <CommentList
              comments={comments}
              canEditItem={c => c.byId === user.id}
              onEditItem={startEditComment}
              onDeleteItem={deleteDraftComment}
            />
          )}
        </section>
      )}

      {step === 1 && isPharmacistPassage && (
        <div className="wizard-stack">
          <section className="panel form-panel">
            <SectionTitle
              n="02"
              title="Perguntas do Farmacêutico"
              desc="Responda às perguntas configuradas exclusivamente para o perfil farmacêutico."
            />
            {activeQuestions.length === 0 ? (
              <div className="notice info compact">
                Nenhuma pergunta cadastrada para Farmacêuticos no momento. Você pode avançar
                normalmente para a próxima etapa.
              </div>
            ) : (
              activeQuestions.map(q => {
                const isTextType = q.responseType === 'text' || q.type === 'text';
                const opts =
                  Array.isArray(q.options) && q.options.length > 0 ? q.options : ['Sim', 'Não'];
                return (
                  <div
                    className="panel"
                    key={q.id}
                    style={{
                      padding: '14px 16px',
                      marginBottom: '12px',
                      background: '#f8fafc'
                    }}
                  >
                    <b>
                      {q.title}
                      {isQuestionRequired(q, shift) ? ' *' : ''}
                    </b>
                    <div style={{ marginTop: '8px' }}>
                      {isTextType ? (
                        <Field label="Resposta (Texto livre)">
                          <textarea
                            rows={2}
                            value={answers[q.id] ?? ''}
                            onChange={e =>
                              setAnswers(v => ({ ...v, [q.id]: e.target.value }))
                            }
                            placeholder="Digite sua resposta..."
                          />
                        </Field>
                      ) : (
                        <Field label="Resposta (Sim ou Não)">
                          <select
                            value={answers[q.id] ?? ''}
                            onChange={e =>
                              setAnswers(v => ({ ...v, [q.id]: e.target.value }))
                            }
                          >
                            <option value="">Selecione uma opção</option>
                            {opts.map(o => (
                              <option key={o} value={o}>
                                {o}
                              </option>
                            ))}
                          </select>
                        </Field>
                      )}
                      {(() => {
                        const rule = getQuestionJustificationRule(q, answers[q.id]);
                        if (!rule?.enabled) return null;
                        return (
                          <Field label={`Justificativa${rule.required ? ' (obrigatória)' : ' (opcional)'}`}>
                            <textarea
                              rows={2}
                              value={justifications[q.id] ?? ''}
                              onChange={e =>
                                setJustifications(v => ({ ...v, [q.id]: e.target.value }))
                              }
                              placeholder="Descreva o que foi identificado e em qual farmácia/setor..."
                            />
                          </Field>
                        );
                      })()}
                    </div>
                  </div>
                );
              })
            )}
          </section>
          <section className="panel form-panel">
            <SectionTitle
              n="+"
              title="Observações do plantão farmacêutico"
              desc="Opcional: registre intercorrências ou orientações para o próximo farmacêutico."
            />
            <Field label={editingCommentId ? 'Editar comentário' : 'Novo comentário'} wide>
              <textarea
                rows="3"
                value={comment}
                onChange={e => setComment(e.target.value)}
                placeholder="Descreva observações relevantes do plantão..."
              />
            </Field>
            <div className="action-group">
              <button
                className="btn secondary"
                type="button"
                onClick={saveComment}
                disabled={!comment.trim()}
              >
                {editingCommentId ? (
                  <>
                    <Check size={16} /> Salvar edição
                  </>
                ) : (
                  <>
                    <Plus size={16} /> Adicionar comentário
                  </>
                )}
              </button>
              {editingCommentId && (
                <button className="btn ghost" type="button" onClick={cancelEditComment}>
                  Cancelar
                </button>
              )}
            </div>
            {comments.length > 0 && (
              <CommentList
                comments={comments}
                canEditItem={c => c.byId === user.id}
                onEditItem={startEditComment}
                onDeleteItem={deleteDraftComment}
              />
            )}
          </section>
        </div>
      )}

      {step === 1 && !isPharmacistPassage && (
        <div className="wizard-stack">
          {activeSections.map(s => (
            <section className="panel form-panel" key={s.id}>
              <div className="section-title">
                <span className="step">✓</span>
                <div>
                  <h2>{s.title}</h2>
                  <p>
                    Preencha as quantidades conferidas.{' '}
                    {s.requiredByShift?.[shift.toLowerCase()]
                      ? 'Obrigatório neste turno.'
                      : 'Campo pode permanecer pendente conforme configuração.'}
                  </p>
                </div>
              </div>
              <div
                className={`quantity-grid ${
                  s.fields.every(f => f.type === 'number') ? 'numeric' : ''
                }`}
              >
                {s.fields.map(f => (
                  <Field
                    key={f.id}
                    label={`${f.label}${isRequired(s, f, shift) ? ' *' : ''}`}
                  >
                    <input
                      className={f.type === 'number' ? 'quantity-input' : ''}
                      type={f.type === 'number' ? 'number' : 'text'}
                      min={f.type === 'number' ? '0' : undefined}
                      value={values[`${s.id}.${f.id}`] ?? ''}
                      onChange={e =>
                        setValues(v => ({ ...v, [`${s.id}.${f.id}`]: e.target.value }))
                      }
                      placeholder={f.type === 'number' ? 'Qtd.' : 'Digite a informação'}
                    />
                  </Field>
                ))}
              </div>
            </section>
          ))}
          {activeQuestions.map(q => {
            const isTextType = q.responseType === 'text' || q.type === 'text';
            const opts =
              Array.isArray(q.options) && q.options.length > 0 ? q.options : ['Sim', 'Não'];
            return (
              <section className="panel form-panel" key={q.id}>
                <div className="section-title">
                  <span className="step">?</span>
                  <div>
                    <h2>{q.title}</h2>
                    <p>
                      {isQuestionRequired(q, shift)
                        ? 'Resposta obrigatória neste turno.'
                        : 'Pergunta complementar.'}
                    </p>
                  </div>
                </div>
                {isTextType ? (
                  <Field label={`Resposta${isQuestionRequired(q, shift) ? ' *' : ''}`}>
                    <textarea
                      rows={2}
                      value={answers[q.id] ?? ''}
                      onChange={e => setAnswers(v => ({ ...v, [q.id]: e.target.value }))}
                      placeholder="Digite a resposta..."
                    />
                  </Field>
                ) : (
                  <Field label={`Resposta${isQuestionRequired(q, shift) ? ' *' : ''}`}>
                    <select
                      value={answers[q.id] ?? ''}
                      onChange={e => setAnswers(v => ({ ...v, [q.id]: e.target.value }))}
                    >
                      <option value="">Selecione uma opção</option>
                      {opts.map(o => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
              </section>
            );
          })}
          <section className="panel form-panel">
            <SectionTitle
              n="+"
              title="Comentários durante o plantão"
              desc="Registre, edite ou remova ocorrências antes de concluir a passagem."
            />
            <div className="field-grid">
              <Field label={editingCommentId ? 'Editar comentário' : 'Novo comentário'} wide>
                <textarea
                  rows="3"
                  value={comment}
                  onChange={e => setComment(e.target.value)}
                  placeholder="Descreva uma intercorrência, pendência ou orientação..."
                />
              </Field>
            </div>
            <div className="action-group">
              <button
                className="btn secondary"
                type="button"
                onClick={saveComment}
                disabled={!comment.trim()}
              >
                {editingCommentId ? (
                  <>
                    <Check size={16} /> Salvar edição
                  </>
                ) : (
                  <>
                    <Plus size={16} /> Adicionar comentário
                  </>
                )}
              </button>
              {editingCommentId && (
                <button className="btn ghost" type="button" onClick={cancelEditComment}>
                  Cancelar
                </button>
              )}
            </div>
            {comments.length > 0 && (
              <CommentList
                comments={comments}
                canEditItem={c => c.byId === user.id}
                onEditItem={startEditComment}
                onDeleteItem={deleteDraftComment}
              />
            )}
          </section>
        </div>
      )}

      {step === 2 && (
        <section className="panel form-panel">
          <SectionTitle
            n="03"
            title="Revisão e assinatura"
            desc="Confira as informações. Ao concluir, a passagem será enviada para recebimento."
          />
          <div className="review-grid">
            <div>
              <span>Data</span>
              <b>{dateBR(initialData?.date || today())}</b>
            </div>
            <div>
              <span>Turno</span>
              <b>{shift}</b>
            </div>
            <div>
              <span>Setor de origem</span>
              <b>{unitLabel(unit)}</b>
            </div>
            <div>
              <span>Responsável</span>
              <b>{user.name}</b>
            </div>
          </div>
          <div className="action-group summary-heading-actions wizard-summary-controls">
            <span className="muted">Tamanho do resumo</span>
            <div className="summary-font-controls" aria-label="Ajustar tamanho do texto do resumo">
              <button type="button" title="Diminuir letra" aria-label="Diminuir letra" disabled={(uiPreferences.summaryFontSize || 14) <= 12} onClick={() => onUiPreferenceChange?.({ summaryFontSize: (uiPreferences.summaryFontSize || 14) - 1 })}>A−</button>
              <span>{uiPreferences.summaryFontSize || 14}px</span>
              <button type="button" title="Aumentar letra" aria-label="Aumentar letra" disabled={(uiPreferences.summaryFontSize || 14) >= 22} onClick={() => onUiPreferenceChange?.({ summaryFontSize: (uiPreferences.summaryFontSize || 14) + 1 })}>A+</button>
            </div>
          </div>
          <SummaryText
            text={makeSummary(
              {
                date: initialData?.date || today(),
                shift,
                unit,
                passageKind: effectiveKind,
                orders,
                values,
                answers,
                questionSnapshot: buildQuestionSnapshot(),
                comments,
                createdBy: user.name,
                createdAt: initialData?.createdAt || stamp()
              },
              activeSections,
              activeQuestions
            )}
            fontSize={uiPreferences.summaryFontSize || 14}
          />
          <div className="signature-box">
            <ShieldCheck />
            <div>
              <b>Assinatura do responsável</b>
              <span>Ao concluir, sua identidade e o horário serão registrados nesta passagem.</span>
            </div>
            <span className="signature-name">{user.name}</span>
          </div>
        </section>
      )}

      {error && <div className="error-msg">{error}</div>}
      <div className="form-actions">
        <button
          className="btn secondary"
          type="button"
          onClick={() => (step === 0 ? onCancel() : setStep(s => s - 1))}
        >
          {step === 0 ? 'Cancelar' : 'Voltar'}
        </button>
        <div className="action-group">
          <button className="btn ghost" type="button" onClick={saveDraft}>
            <Save size={16} /> Salvar rascunho
          </button>
          {step < 2 ? (
            <button
              className="btn primary"
              type="button"
              onClick={() => handleAdvanceStep(setStep)}
            >
              Próxima etapa <ChevronRight size={16} />
            </button>
          ) : (
            <button className="btn primary" type="button" onClick={complete}>
              <Send size={16} /> Assinar e enviar passagem
            </button>
          )}
        </div>
      </div>
    </>
  );
}
function SectionTitle({ n, title, desc }) {
  return (
    <div className="section-title">
      <span className="step">{n}</span>
      <div>
        <h2>{title}</h2>
        <p>{desc}</p>
      </div>
    </div>
  );
}

function isRequired(s, f, shift) {
  const rule = f.requiredByShift || s.requiredByShift || {};
  return rule[shift.toLowerCase()] === true || f.required === true || s.required === true;
}

function isQuestionRequired(q, shift) {
  return q.requiredByShift?.[shift.toLowerCase()] === true || q.required === true;
}

function RecordList({
  title,
  description,
  records,
  onOpen,
  empty,
  searchable,
  isAdmin = false,
  currentUser,
  onDelete,
  onResetPassages
}) {
  const [query, setQuery] = useState('');
  const filtered = records.filter(r =>
    [
      r.createdBy,
      r.shift,
      r.passageKind === 'pharmacist' ? 'farmaceutico farmacêutico global' : 'auxiliar',
      unitLabel(r.unit || 'surgery'),
      ...(r.orders || []).flatMap(o => [o.number, o.type])
    ]
      .join(' ')
      .toLowerCase()
      .includes(query.toLowerCase())
  );

  const handleResetPassages = () => {
    if (!isAdmin) return;
    const typed = prompt('Para resetar as passagens de homologação, digite RESETAR:');
    if (typed !== 'RESETAR') return;
    if (
      !window.confirm(
        'Confirma remover as passagens registradas? Os usuários cadastrados e o Caderno de Perdas serão mantidos.'
      )
    ) {
      return;
    }
    onResetPassages?.();
  };

  return (
    <>
      <Heading
        eyebrow="REGISTROS"
        title={title}
        description={description}
        action={
          isAdmin ? (
            <button className="btn danger" type="button" onClick={handleResetPassages}>
              <RotateCcw size={15} /> Resetar passagens
            </button>
          ) : null
        }
      />
      <section className="panel">
        {searchable && (
          <div className="search-row">
            <div className="searchbox">
              <Search size={17} />
              <input
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Buscar por pedido, turno, setor ou responsável..."
              />
            </div>
            <span className="muted">{filtered.length} registro(s)</span>
          </div>
        )}
        {filtered.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Unidade / Setor</th>
                  <th>Turno</th>
                  <th>Tipo</th>
                  <th>Pedidos</th>
                  <th>Passado por</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {[...filtered]
                  .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
                  .map(r => (
                    <tr key={r.id}>
                      <td>{dateBR(r.date)}</td>
                      <td>{unitLabel(r.unit || 'surgery')}</td>
                      <td>{r.shift}</td>
                      <td>
                        {r.passageKind === 'pharmacist' ? 'Farmacêutico' : 'Auxiliar'}
                      </td>
                      <td>{(r.orders || []).map(o => o.number).join(', ') || '—'}</td>
                      <td>{r.createdBy}</td>
                      <td>
                        <Status status={r.status} />
                      </td>
                      <td>
                        <div className="action-group">
                          <button className="text-btn" type="button" onClick={() => onOpen(r)}>
                            Abrir
                          </button>
                          {(isAdmin || (r.status === 'draft' && r.createdById === currentUser?.id)) && (
                            <button
                              className="icon-action danger"
                              title={isAdmin ? 'Excluir esta passagem' : 'Excluir seu próprio rascunho'}
                              type="button"
                              onClick={() => {
                                const message = isAdmin
                                  ? 'Excluir esta passagem específica?'
                                  : 'Excluir este rascunho iniciado por você? Esta ação não poderá ser desfeita.';
                                if (window.confirm(message)) onDelete?.(r.id);
                              }}
                            >
                              <Trash2 size={15} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            icon={<FileText />}
            title={empty || 'Nenhum registro encontrado'}
            text="Os registros correspondentes aparecerão aqui."
          />
        )}
      </section>
    </>
  );
}

function makeSummary(r, sections, questions) {
  const createdAtLabel = r.createdAt
    ? new Date(r.createdAt).toLocaleString('pt-BR')
    : 'Não informada';
  const isPharma = r.passageKind === 'pharmacist';
  const headerTitle = isPharma
    ? `PASSAGEM DE PLANTÃO FARMACÊUTICA · ORIGEM: ${unitLabel(r.unit || 'surgery').toUpperCase()}`
    : `PASSAGEM DE PLANTÃO — ${unitLabel(r.unit || 'surgery').toUpperCase()}`;

  const lines = [
    headerTitle,
    `Data: ${dateBR(r.date)} | Turno: ${r.shift}`,
    `Setor de origem: ${unitLabel(r.unit || 'surgery')}`,
    `Responsável: ${r.createdBy}`,
    `Criada em: ${createdAtLabel}`,
    ''
  ];

  if (!isPharma) {
    if (r.orders?.length) {
      lines.push(
        `Foram registrados ${r.orders.length} pedido(s): ${r.orders
          .map(o => `nº ${o.number} (${o.type.toLowerCase()})`)
          .join('; ')}.`
      );
    } else {
      lines.push('Não houve pedidos registrados nesta passagem.');
    }
  }

  const narrative = [];
  sections.forEach(s => {
    const vals = s.fields.map(f => ({ label: f.label, value: r.values?.[`${s.id}.${f.id}`] }));
    const filled = vals.filter(
      x => x.value !== undefined && String(x.value).trim() !== ''
    );
    if (!filled.length) {
      if (vals.length) narrative.push(`${s.title}: conferência pendente.`);
      return;
    }
    const numeric = vals.every(
      x => x.value === undefined || x.value === '' || !Number.isNaN(Number(x.value))
    );
    if (numeric) {
      const details = vals
        .map(
          x =>
            `${x.label.toLowerCase()}: ${
              x.value !== undefined && x.value !== '' ? x.value : 'pendente'
            }`
        )
        .join(' e ');
      narrative.push(`${s.title}: ${details}.`);
    } else {
      narrative.push(
        `${s.title}: ${vals.map(x => `${x.label}: ${x.value || 'pendente'}`).join('; ')}.`
      );
    }
    const physicalForAlert = vals.find(x =>
      /físico|fisico|prateleira|armário|armario/.test(x.label.toLowerCase())
    );
    if (
      s.alertOnZero &&
      physicalForAlert?.value !== undefined &&
      physicalForAlert.value !== '' &&
      Number(physicalForAlert.value) === 0
    ) {
      narrative.push(`Atenção: ${s.title} apresenta estoque físico zerado.`);
    }
    if (s.alertOnDivergence) {
      const physical = vals.find(x => /físico|fisico/.test(x.label.toLowerCase()));
      const system = vals.find(x => /sistema/.test(x.label.toLowerCase()));
      if (
        physical?.value !== undefined &&
        physical.value !== '' &&
        system?.value !== undefined &&
        system.value !== '' &&
        Number(physical.value) !== Number(system.value)
      ) {
        narrative.push(
          `Atenção: foi identificada divergência entre o saldo do sistema (${system.value}) e o estoque físico (${physical.value}) de ${s.title}.`
        );
      }
    }
  });
  if (narrative.length) lines.push('', 'CONFERÊNCIAS REALIZADAS', ...narrative);

  // Snapshot histórico tem prioridade para preservar pergunta e resposta originais mesmo se editada/excluída depois
  if (Array.isArray(r.questionSnapshot) && r.questionSnapshot.length > 0) {
    const snapLines = r.questionSnapshot
      .filter(item => item.answer !== undefined && String(item.answer).trim() !== '')
      .map(item =>
        `${item.title}: ${item.answer}${String(item.justification || '').trim() ? ` — Justificativa: ${item.justification.trim()}` : ''}`
      );
    if (snapLines.length) {
      lines.push(
        '',
        isPharma ? 'PERGUNTAS DO FARMACÊUTICO' : 'INFORMAÇÕES COMPLEMENTARES',
        ...snapLines
      );
    }
  } else {
    const answered = questions.filter(
      q => r.answers?.[q.id] !== undefined && String(r.answers[q.id]).trim() !== ''
    );
    if (answered.length) {
      lines.push(
        '',
        isPharma ? 'PERGUNTAS DO FARMACÊUTICO' : 'INFORMAÇÕES COMPLEMENTARES',
        ...answered.map(q =>
          `${q.title}: ${r.answers[q.id]}${String(r.justifications?.[q.id] || '').trim() ? ` — Justificativa: ${r.justifications[q.id].trim()}` : ''}`
        )
      );
    }
  }

  if (r.comments?.length) {
    lines.push('', 'OBSERVAÇÕES E OCORRÊNCIAS');
    r.comments.forEach(c =>
      lines.push(
        `• ${c.text}${c.isAddendum ? ' [Ressalva]' : ''} — ${c.by}, ${new Date(
          c.at
        ).toLocaleString('pt-BR')}${
          c.editedAt ? ` (editado em ${new Date(c.editedAt).toLocaleString('pt-BR')})` : ''
        }`
      )
    );
  }
  if (r.signature) {
    lines.push(
      '',
      `Passagem realizada por ${r.signature.name}, em ${new Date(
        r.signature.at
      ).toLocaleString('pt-BR')}.`
    );
  }
  if (r.receipt) {
    lines.push(
      `Recebida por ${r.receipt.name}, em ${new Date(r.receipt.at).toLocaleString('pt-BR')}.`
    );
  }
  return lines.join('\n');
}

function getStockAlerts(records, sections) {
  const alerts = [];
  const ordered = [...(records || [])]
    .filter(r => r.status !== 'draft' && r.passageKind !== 'pharmacist')
    .sort((a, b) =>
      (b.submittedAt || b.updatedAt || b.createdAt || '').localeCompare(
        a.submittedAt || a.updatedAt || a.createdAt || ''
      )
    );
  const seen = new Set();
  ordered.forEach(r =>
    sections
      .filter(s => {
        if (s.scope === 'pharmacists') return false;
        return !s.scope || s.scope === 'both' || s.scope === r.unit || r.unit === 'both';
      }).sort((a,b) => Number(a[r.unit === 'central' ? 'orderCentral' : 'orderSurgery'] ?? 999999) - Number(b[r.unit === 'central' ? 'orderCentral' : 'orderSurgery'] ?? 999999))
      .forEach(s => {
        if (!s.alertOnZero && !s.alertOnDivergence) return;
        const unit = r.unit || 'surgery';
        const latestKey = `${unit}:${s.id}`;
        if (seen.has(latestKey)) return;
        const vals = s.fields.map(f => ({
          label: String(f.label || '').toLowerCase(),
          value: r.values?.[`${s.id}.${f.id}`]
        }));
        const physical = vals.find(x =>
          /físico|fisico|prateleira|armário|armario/.test(x.label)
        );
        const system = vals.find(x => /sistema/.test(x.label));
        if (!physical || physical.value === undefined || physical.value === '') return;
        const p = Number(physical.value);
        const sys =
          system && system.value !== undefined && system.value !== ''
            ? Number(system.value)
            : null;
        if (!Number.isFinite(p)) return;
        seen.add(latestKey);
        const diverges = s.alertOnDivergence && sys !== null && Number.isFinite(sys) && p !== sys;
        const physicalZero = s.alertOnZero && p === 0;
        if (!diverges && !physicalZero) return;
        const kind =
          physicalZero && diverges ? 'both' : physicalZero ? 'zero' : 'divergence';
        const message = `Estoque no sistema: ${
          sys === null ? 'não informado' : sys + ' unidade(s)'
        } · Estoque físico: ${physical.value} unidade(s).${
          physicalZero ? ' Estoque físico zerado.' : ''
        }${diverges ? ' Há divergência entre os estoques.' : ''}`;
        alerts.push({
          key: `${r.id}:${s.id}:${kind}:${sys === null ? 'na' : sys}:${physical.value}`,
          unit,
          kind,
          title: `${s.title} — ${
            physicalZero ? 'estoque físico zerado' : 'divergência de estoque'
          }`,
          message,
          recordId: r.id,
          sectionId: s.id,
          date: dateBR(r.date),
          shift: r.shift,
          by: r.signature?.name || r.createdBy
        });
      })
  );
  return alerts.sort((a, b) => b.recordId.localeCompare(a.recordId)).slice(0, 50);
}

function SummaryText({ text, fontSize = 14 }) {
  return <pre className="summary-text" style={{ fontSize: String(fontSize) + 'px' }}>{text}</pre>;
}

function CommentList({
  comments,
  canEditItem = () => false,
  canDeleteItem = () => false,
  onEditItem,
  onDeleteItem
}) {
  return (
    <div className="comments-list">
      {comments.map(c => (
        <div className="comment-item" key={c.id}>
          <MessageSquare size={16} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <p>
              {c.isAddendum && <b>[Ressalva] </b>}
              {c.text}
            </p>
            <small>
              {c.by} · {new Date(c.at).toLocaleString('pt-BR')}
              {c.editedAt ? ` · editado em ${new Date(c.editedAt).toLocaleString('pt-BR')}` : ''}
            </small>
          </div>
          {(canEditItem(c) || canDeleteItem(c)) && (
            <div className="action-group">
              {canEditItem(c) && (
                <button
                  className="icon-action"
                  title="Editar comentário"
                  type="button"
                  onClick={() => onEditItem?.(c)}
                >
                  <Pencil size={15} />
                </button>
              )}
              {canDeleteItem(c) && (
                <button
                  className="icon-action danger"
                  title="Excluir comentário"
                  type="button"
                  onClick={() => onDeleteItem?.(c.id)}
                >
                  <Trash2 size={15} />
                </button>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Detail({ record, current, sections, questions, onBack, onUpdate, onContinue, uiPreferences = defaultUiPreferences, onUiPreferenceChange }) {
  const [comment, setComment] = useState('');
  const [editingCommentId, setEditingCommentId] = useState(null);
  const [isAddendum, setIsAddendum] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const isReceived = record.status === 'received' || !!record.receipt;
  const isAuthor = record.createdById === current.id || record.signature?.userId === current.id;
  const canAuthorAddendum = !isReceived && isAuthor && record.status === 'pending';
  const canReceiverComment = !isReceived && record.status === 'pending';

  const summary = makeSummary(
    record,
    record.passageKind === 'pharmacist'
      ? sections.filter(s => s.scope === 'pharmacists').sort((a,b) => Number(a.orderPharmacist ?? 999999) - Number(b.orderPharmacist ?? 999999))
      : sections.filter(s => {
          if (s.scope === 'pharmacists') return false;
          return !s.scope || s.scope === 'both' || s.scope === record.unit || record.unit === 'both';
        }).sort((a,b) => Number(a[record.unit === 'central' ? 'orderCentral' : 'orderSurgery'] ?? 999999) - Number(b[record.unit === 'central' ? 'orderCentral' : 'orderSurgery'] ?? 999999)),
    questions.filter(q => {
      const nq = normalizeQuestionItem(q);
      if (record.passageKind === 'pharmacist') return nq.audience === 'pharmacist';
      if (nq.audience === 'pharmacist') return false;
      return !nq.scope || nq.scope === 'both' || nq.scope === record.unit || record.unit === 'both';
    })
  );

  const saveDetailComment = () => {
    if (!comment.trim() || isReceived) return;
    if (editingCommentId) {
      onUpdate(record.id, {
        comments: (record.comments || []).map(c =>
          c.id === editingCommentId ? { ...c, text: comment.trim(), editedAt: stamp() } : c
        )
      });
      setEditingCommentId(null);
    } else {
      const markAsAddendum = isAddendum && canAuthorAddendum;
      onUpdate(record.id, {
        comments: [
          ...(record.comments || []),
          {
            id: uid(),
            text: comment.trim(),
            by: current.name,
            byId: current.id,
            at: stamp(),
            isAddendum: markAsAddendum
          }
        ]
      });
      setIsAddendum(false);
    }
    setComment('');
  };

  const startEditDetailComment = c => {
    if (isReceived) return;
    setEditingCommentId(c.id);
    setComment(c.text);
  };

  const cancelEditDetailComment = () => {
    setEditingCommentId(null);
    setComment('');
    setIsAddendum(false);
  };

  const confirm = () => {
    if (current.password !== password) {
      setError('Senha incorreta. Confira sua senha individual.');
      return;
    }
    if (record.createdById === current.id) {
      setError('Quem passou o plantão não pode confirmar o próprio recebimento.');
      return;
    }
    const receipt = { userId: current.id, name: current.name, at: stamp() };
    onUpdate(record.id, { status: 'received', receipt });
    setPassword('');
    setBirthDate('');
    setError('');
    setEditingCommentId(null);
  };

  return (
    <>
      <Heading
        eyebrow={
          record.passageKind === 'pharmacist'
            ? 'DETALHES · PASSAGEM FARMACÊUTICA'
            : 'DETALHES DA PASSAGEM'
        }
        title={`Passagem · ${record.shift}`}
        description={`Origem: ${unitLabel(record.unit || 'surgery')} · ${dateBR(record.date)} · ${
          record.createdBy
        }`}
        action={
          <button className="btn secondary" onClick={onBack}>
            <ArrowLeft size={16} /> Voltar
          </button>
        }
      />
      <div className="detail-grid">
        <section className="panel summary-panel">
          <div className="panel-head">
            <div>
              <h2>
                <FileText size={18} /> Resumo da passagem
              </h2>
              <p>Registro organizado para leitura do próximo plantão.</p>
            </div>
            <div className="action-group summary-heading-actions">
              <div className="summary-font-controls" aria-label="Ajustar tamanho do texto">
                <button
                  type="button"
                  title="Diminuir letra"
                  aria-label="Diminuir letra"
                  disabled={(uiPreferences.summaryFontSize || 14) <= 12}
                  onClick={() => onUiPreferenceChange?.({ summaryFontSize: (uiPreferences.summaryFontSize || 14) - 1 })}
                >A−</button>
                <span>{uiPreferences.summaryFontSize || 14}px</span>
                <button
                  type="button"
                  title="Aumentar letra"
                  aria-label="Aumentar letra"
                  disabled={(uiPreferences.summaryFontSize || 14) >= 22}
                  onClick={() => onUiPreferenceChange?.({ summaryFontSize: (uiPreferences.summaryFontSize || 14) + 1 })}
                >A+</button>
              </div>
              <button
                className="icon-action"
                title="Copiar resumo"
                onClick={() => navigator.clipboard?.writeText(summary)}
              >
                <Copy size={17} />
              </button>
              <button className="icon-action" title="Imprimir" onClick={() => window.print()}>
                <Printer size={17} />
              </button>
            </div>
          </div>
          <SummaryText text={summary} fontSize={uiPreferences.summaryFontSize || 14} />

          {!isReceived ? (
            <div className="comment-editor">
              <h3>
                <MessageSquare size={17} />{' '}
                {editingCommentId
                  ? 'Editar comentário'
                  : canAuthorAddendum
                  ? 'Adicionar comentário ou ressalva'
                  : 'Adicionar comentário de recebimento'}
              </h3>
              {canAuthorAddendum && !editingCommentId && (
                <div className="check-row">
                  <label>
                    <input
                      type="checkbox"
                      checked={isAddendum}
                      onChange={e => setIsAddendum(e.target.checked)}
                    />{' '}
                    Registrar como ressalva de quem criou e assinou
                  </label>
                </div>
              )}
              <textarea
                rows="2"
                value={comment}
                onChange={e => setComment(e.target.value)}
                placeholder={
                  canAuthorAddendum
                    ? 'Registre uma ressalva, complemento ou observação...'
                    : 'Registre uma observação antes de assinar o recebimento...'
                }
              />
              <div className="action-group">
                <button
                  className="btn secondary"
                  onClick={saveDetailComment}
                  disabled={!comment.trim()}
                >
                  {editingCommentId ? (
                    <>
                      <Check size={16} /> Salvar edição
                    </>
                  ) : (
                    <>
                      <Plus size={16} /> Salvar comentário
                    </>
                  )}
                </button>
                {editingCommentId && (
                  <button
                    className="btn ghost"
                    type="button"
                    onClick={cancelEditDetailComment}
                  >
                    Cancelar
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="notice info compact">
              Após a assinatura do recebimento, este plantão está encerrado e não permite edição
              nem exclusão.
            </div>
          )}

          {record.comments?.length > 0 && (
            <CommentList
              comments={record.comments}
              canEditItem={c =>
                !isReceived &&
                c.byId === current.id &&
                (canAuthorAddendum || canReceiverComment)
              }
              onEditItem={startEditDetailComment}
            />
          )}
        </section>

        <aside className="panel receive-panel">
          <h2>Situação</h2>
          <Status status={record.status} />
          <div className="timeline">
            <div>
              <span className="timeline-dot done" />
              <b>Passagem criada</b>
              <small>
                {record.createdBy} · {new Date(record.createdAt).toLocaleString('pt-BR')}
              </small>
            </div>
            <div>
              <span className={`timeline-dot ${record.signature ? 'done' : ''}`} />
              <b>Passagem assinada</b>
              <small>
                {record.signature
                  ? `${record.signature.name} · ${new Date(
                      record.signature.at
                    ).toLocaleString('pt-BR')}`
                  : 'Pendente'}
              </small>
            </div>
            <div>
              <span className={`timeline-dot ${record.receipt ? 'done' : ''}`} />
              <b>Recebimento</b>
              <small>
                {record.receipt
                  ? `${record.receipt.name} · ${new Date(
                      record.receipt.at
                    ).toLocaleString('pt-BR')}`
                  : 'Aguardando confirmação'}
              </small>
            </div>
          </div>
          {record.status === 'draft' ? (
            <>
              <div className="notice info compact">
                Esta passagem ainda é um rascunho. Ela não foi enviada para recebimento.
              </div>
              {record.createdById === current.id && (
                <button className="btn primary full" onClick={onContinue}>
                  <Pencil size={16} /> Continuar preenchimento
                </button>
              )}
            </>
          ) : record.status === 'pending' ? (
            <>
              <p>
                Leia o resumo e confirme o recebimento com sua senha individual. Após assinar, não será
                possível editar ou excluir.
              </p>
              <Field label="Confirme sua senha">
                <input
                  type="password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Sua senha"
                />
              </Field>
              {error && <div className="error-msg">{error}</div>}
              <button className="btn primary full" onClick={confirm} disabled={!password}>
                <CheckCircle2 size={17} /> Receber plantão
              </button>
            </>
          ) : (
            <div className="received-box">
              <CheckCircle2 />
              <b>Plantão recebido</b>
              <span>Por {record.receipt?.name}</span>
            </div>
          )}
        </aside>
      </div>
    </>
  );
}

function MessagesPage({ current, users, messages, allMessages, setMessages }) {
  const isAux = isAuxRole(current?.role);
  const activeOthers = users.filter(u => u.active && u.id !== current.id);
  const pharmacists = activeOthers.filter(u => isPharmacistOrAdminRole(u.role));
  const auxiliaries = activeOthers.filter(u => isAuxRole(u.role));
  const pharmaAndAux = activeOthers.filter(
    u => isPharmacistOrAdminRole(u.role) || isAuxRole(u.role)
  );

  const allowedIndividualUsers = isAux ? pharmacists : activeOthers;

  const [selectedId, setSelectedId] = useState(null);
  const [mode, setMode] = useState('individual');
  const [recipientId, setRecipientId] = useState('');
  const [body, setBody] = useState('');
  const [reply, setReply] = useState('');
  const [showCompose, setShowCompose] = useState(false);

  const selected = messages.find(m => m.id === selectedId);
  const baseList = Array.isArray(allMessages) ? allMessages : messages;

  const resolveRecipients = () => {
    if (mode === 'all_pharmacists') return pharmacists.map(u => u.id);
    if (isAux) return recipientId ? [recipientId] : [];
    if (mode === 'all_auxiliaries') return auxiliaries.map(u => u.id);
    if (mode === 'pharmacists_and_auxiliaries') return pharmaAndAux.map(u => u.id);
    if (mode === 'individual') return recipientId ? [recipientId] : [];
    return [];
  };

  const modeLabel = m => {
    const map = {
      all: 'Todos os farmacêuticos',
      all_pharmacists: 'Todos os farmacêuticos',
      all_auxiliaries: 'Todos os auxiliares',
      pharmacists_and_auxiliaries: 'Farmacêuticos e auxiliares',
      individual: 'Mensagem direta'
    };
    return map[m] || 'Mensagem direta';
  };

  const send = () => {
    if (!body.trim()) return;
    if (mode === 'individual' && !recipientId) return;
    const recipients = resolveRecipients();
    if (!recipients.length) {
      alert('Não há destinatários ativos disponíveis para este envio.');
      return;
    }
    const thread = {
      id: uid(),
      senderId: current.id,
      senderName: current.name,
      recipientIds: recipients,
      mode,
      createdAt: stamp(),
      posts: [
        {
          id: uid(),
          authorId: current.id,
          authorName: current.name,
          body: body.trim(),
          createdAt: stamp()
        }
      ],
      readBy: [current.id]
    };
    setMessages([thread, ...baseList]);
    setBody('');
    setRecipientId('');
    setShowCompose(false);
    setSelectedId(thread.id);
  };

  const sendReply = () => {
    if (!reply.trim() || !selected) return;
    const trimmedReply = reply.trim();
    const isGroupBroadcast = selected.mode && selected.mode !== 'individual';

    if (isGroupBroadcast && selected.senderId !== current.id) {
      const existingPrivate = baseList.find(
        m =>
          m.mode === 'individual' &&
          m.parentBroadcastId === selected.id &&
          ((m.senderId === current.id && m.recipientIds?.[0] === selected.senderId) ||
            (m.senderId === selected.senderId && m.recipientIds?.[0] === current.id))
      );

      if (existingPrivate) {
        const updatedPrivate = {
          ...existingPrivate,
          posts: [
            ...(existingPrivate.posts || []),
            {
              id: uid(),
              authorId: current.id,
              authorName: current.name,
              body: trimmedReply,
              createdAt: stamp()
            }
          ],
          readBy: [current.id]
        };
        setMessages(baseList.map(m => (m.id === existingPrivate.id ? updatedPrivate : m)));
        setSelectedId(existingPrivate.id);
      } else {
        const privateThread = {
          id: uid(),
          senderId: current.id,
          senderName: current.name,
          recipientIds: [selected.senderId],
          mode: 'individual',
          parentBroadcastId: selected.id,
          createdAt: stamp(),
          posts: [
            {
              id: uid(),
              authorId: current.id,
              authorName: current.name,
              body: trimmedReply,
              createdAt: stamp()
            }
          ],
          readBy: [current.id]
        };
        setMessages([privateThread, ...baseList]);
        setSelectedId(privateThread.id);
      }
      setReply('');
      return;
    }

    const next = {
      ...selected,
      posts: [
        ...(selected.posts || []),
        {
          id: uid(),
          authorId: current.id,
          authorName: current.name,
          body: trimmedReply,
          createdAt: stamp()
        }
      ],
      readBy: [current.id]
    };
    setMessages(baseList.map(m => (m.id === selected.id ? next : m)));
    setReply('');
  };

  const markRead = m => {
    if (!(m.readBy || []).includes(current.id)) {
      setMessages(
        baseList.map(x =>
          x.id === m.id ? { ...x, readBy: [...(x.readBy || []), current.id] } : x
        )
      );
    }
  };

  const openThread = m => {
    setSelectedId(m.id);
    markRead(m);
  };

  const threadTitle = m => {
    if (m.mode === 'individual') {
      const otherId = m.senderId === current.id ? m.recipientIds?.[0] : m.senderId;
      return users.find(u => u.id === otherId)?.name || m.senderName;
    }
    return modeLabel(m.mode);
  };

  const replyGoesPrivateToSender =
    selected && selected.mode && selected.mode !== 'individual' && selected.senderId !== current.id;

  return (
    <>
      <Heading
        eyebrow="COMUNICAÇÃO INTERNA"
        title="Mensagens"
        description={
          isAux
            ? 'Auxiliares podem enviar mensagens apenas para um farmacêutico ou para todos os farmacêuticos.'
            : 'Envie mensagens individuais ou coletivas para farmacêuticos, auxiliares ou ambos.'
        }
        action={
          <button className="btn primary" onClick={() => setShowCompose(v => !v)}>
            <Send size={16} /> Nova mensagem
          </button>
        }
      />
      {showCompose && (
        <section className="panel compose-message">
          <h2>Nova mensagem</h2>
          <Field label="Enviar para">
            <select
              value={mode}
              onChange={e => {
                setMode(e.target.value);
                setRecipientId('');
              }}
            >
              <option value="individual">
                {isAux ? 'Farmacêutico específico' : 'Pessoa específica'}
              </option>
              <option value="all_pharmacists">Todos os farmacêuticos</option>
              {!isAux && <option value="all_auxiliaries">Todos os auxiliares</option>}
              {!isAux && (
                <option value="pharmacists_and_auxiliaries">
                  Farmacêuticos e auxiliares juntos
                </option>
              )}
            </select>
          </Field>
          {mode === 'individual' && (
            <Field label="Selecione o destinatário">
              <select value={recipientId} onChange={e => setRecipientId(e.target.value)}>
                <option value="">Escolha...</option>
                {allowedIndividualUsers.map(u => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({roleLabel(u.role)})
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Mensagem">
            <textarea
              rows="4"
              value={body}
              onChange={e => setBody(e.target.value)}
              placeholder="Escreva sua mensagem..."
            />
          </Field>
          <div className="action-group">
            <button className="btn secondary" onClick={() => setShowCompose(false)}>
              Cancelar
            </button>
            <button
              className="btn primary"
              onClick={send}
              disabled={!body.trim() || (mode === 'individual' && !recipientId)}
            >
              <Send size={15} /> Enviar mensagem
            </button>
          </div>
        </section>
      )}
      <div className="messages-layout">
        <section className="panel message-list-panel">
          <h2>Conversas</h2>
          {messages.length ? (
            messages.map(m => {
              const last = m.posts?.[m.posts.length - 1];
              const unread =
                last &&
                last.authorId !== current.id &&
                !(m.readBy || []).includes(current.id);
              return (
                <button
                  key={m.id}
                  className={`message-thread ${selectedId === m.id ? 'selected' : ''}`}
                  onClick={() => openThread(m)}
                >
                  <span className="thread-avatar">
                    <MessageSquare size={16} />
                  </span>
                  <span className="thread-copy">
                    <b>
                      {m.senderId === current.id
                        ? `Para: ${threadTitle(m)}`
                        : `${m.senderName} · ${modeLabel(m.mode)}`}
                    </b>
                    <small>{last?.body || 'Sem conteúdo'}</small>
                    <small>
                      {last ? new Date(last.createdAt).toLocaleString('pt-BR') : ''}
                    </small>
                  </span>
                  {unread && <i className="unread-dot" />}
                </button>
              );
            })
          ) : (
            <Empty
              icon={<MessageSquare />}
              title="Nenhuma mensagem"
              text="Clique em “Nova mensagem” para iniciar uma conversa individual ou coletiva."
            />
          )}
        </section>
        <section className="panel message-conversation">
          {selected ? (
            <>
              <div className="conversation-heading">
                <div>
                  <h2>{threadTitle(selected)}</h2>
                  <p>
                    {selected.mode === 'individual'
                      ? `Conversa direta · ${selected.posts?.length || 0} mensagem(ns)`
                      : `${modeLabel(selected.mode)} · ${selected.posts?.length || 0} mensagem(ns)`}
                  </p>
                </div>
              </div>
              <div className="conversation-posts">
                {(selected.posts || []).map(post => (
                  <div
                    key={post.id}
                    className={`conversation-post ${
                      post.authorId === current.id ? 'mine' : ''
                    }`}
                  >
                    <div>
                      <b>{post.authorName}</b>
                      <p>{post.body}</p>
                      <small>{new Date(post.createdAt).toLocaleString('pt-BR')}</small>
                    </div>
                  </div>
                ))}
              </div>
              <div className="reply-box">
                {replyGoesPrivateToSender && (
                  <small className="muted">
                    Sua resposta será enviada individualmente apenas para {selected.senderName}.
                  </small>
                )}
                <textarea
                  rows="3"
                  value={reply}
                  onChange={e => setReply(e.target.value)}
                  placeholder="Escreva sua resposta..."
                />
                <button className="btn primary" onClick={sendReply} disabled={!reply.trim()}>
                  <Send size={15} /> Responder
                </button>
              </div>
            </>
          ) : (
            <Empty
              icon={<MessageSquare />}
              title="Selecione uma conversa"
              text="Escolha uma mensagem na lista para visualizar e responder."
            />
          )}
        </section>
      </div>
      <div className="notice info">
        <ShieldCheck size={17} />
        <div>
          <b>Privacidade e sincronização</b>
          <span>
            Respostas a mensagens coletivas vão individualmente apenas para quem enviou a mensagem.
            As conversas são sincronizadas com o Supabase e salvas localmente no navegador.
          </span>
        </div>
      </div>
    </>
  );
}

function Settings({ sections, setSections, questions, setQuestions, cloudConnected }) {
  const [title, setTitle] = useState('');
  const [field, setField] = useState('');
  const [type, setType] = useState('number');
  const [requiredDay, setRequiredDay] = useState(false);
  const [requiredNight, setRequiredNight] = useState(false);
  const [alertZero, setAlertZero] = useState(false);
  const [alertDivergence, setAlertDivergence] = useState(false);
  const [editing, setEditing] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const [editFields, setEditFields] = useState('');
  const [editRequiredDay, setEditRequiredDay] = useState(false);
  const [editRequiredNight, setEditRequiredNight] = useState(false);
  const [editZero, setEditZero] = useState(false);
  const [editDivergence, setEditDivergence] = useState(false);
  const [scope, setScope] = useState('central');
  const [editScope, setEditScope] = useState('surgery');

  // Gestão de Perguntas para Auxiliares (preservada)
  const [qTitle, setQTitle] = useState('');
  const [qOptions, setQOptions] = useState('Sim,Não,Não se aplica');
  const [qDay, setQDay] = useState(false);
  const [qNight, setQNight] = useState(false);
  const [qScope, setQScope] = useState('central');
  const [editQScope, setEditQScope] = useState('surgery');
  const [editingQuestion, setEditingQuestion] = useState(null);
  const [editQTitle, setEditQTitle] = useState('');
  const [editQOptions, setEditQOptions] = useState('');
  const [editQDay, setEditQDay] = useState(false);
  const [editQNight, setEditQNight] = useState(false);

  // Gestão independente de Perguntas para Farmacêuticos
  const [pqTitle, setPqTitle] = useState('');
  const [pqFormat, setPqFormat] = useState('boolean'); // 'boolean' ('Sim ou Não') | 'text' ('Texto livre')
  const [pqJustificationSim, setPqJustificationSim] = useState(false);
  const [pqJustificationSimRequired, setPqJustificationSimRequired] = useState(false);
  const [pqJustificationNao, setPqJustificationNao] = useState(false);
  const [pqJustificationNaoRequired, setPqJustificationNaoRequired] = useState(false);
  const [pqDay, setPqDay] = useState(false);
  const [pqNight, setPqNight] = useState(false);
  const [editingPqId, setEditingPqId] = useState(null);
  const [editPqTitle, setEditPqTitle] = useState('');
  const [editPqFormat, setEditPqFormat] = useState('boolean');
  const [editPqJustificationSim, setEditPqJustificationSim] = useState(false);
  const [editPqJustificationSimRequired, setEditPqJustificationSimRequired] = useState(false);
  const [editPqJustificationNao, setEditPqJustificationNao] = useState(false);
  const [editPqJustificationNaoRequired, setEditPqJustificationNaoRequired] = useState(false);
  const [editPqDay, setEditPqDay] = useState(false);
  const [editPqNight, setEditPqNight] = useState(false);
  const [activeQuestionTab, setActiveQuestionTab] = useState('central');
  const [draggedQuestionId, setDraggedQuestionId] = useState(null);
  const [activeSectionTab, setActiveSectionTab] = useState('central');
  const [draggedSectionId, setDraggedSectionId] = useState(null);

  const normalizedAllQuestions = questions.map(normalizeQuestionItem);
  const auxiliaryQuestions = normalizedAllQuestions.filter(q => q.audience !== 'pharmacist');
  const pharmacistQuestions = normalizedAllQuestions.filter(q => q.audience === 'pharmacist');
  const auxiliaryTabScope = activeQuestionTab === 'central' ? 'central' : 'surgery';
  const visibleAuxiliaryQuestions = auxiliaryQuestions.filter(q => !q.scope || q.scope === 'both' || q.scope === auxiliaryTabScope).sort((a,b) => Number(a[activeQuestionTab === 'central' ? 'orderCentral' : 'orderSurgery'] ?? 999999) - Number(b[activeQuestionTab === 'central' ? 'orderCentral' : 'orderSurgery'] ?? 999999));
  const visiblePharmacistQuestions = [...pharmacistQuestions].sort((a,b) => Number(a.orderPharmacist ?? 999999) - Number(b.orderPharmacist ?? 999999));
  const reorderQuestions = (draggedId, targetId, context) => {
    if (!draggedId || !targetId || draggedId === targetId) return;
    const scopeKey = context === 'central' ? 'orderCentral' : context === 'surgery' ? 'orderSurgery' : 'orderPharmacist';
    const visible = context === 'pharmacist' ? [...pharmacistQuestions].sort((a,b) => Number(a[scopeKey] ?? 999999) - Number(b[scopeKey] ?? 999999)) : auxiliaryQuestions.filter(q => !q.scope || q.scope === 'both' || q.scope === context).sort((a,b) => Number(a[scopeKey] ?? 999999) - Number(b[scopeKey] ?? 999999));
    const from = visible.findIndex(q => q.id === draggedId), to = visible.findIndex(q => q.id === targetId);
    if (from < 0 || to < 0) return;
    const reordered = [...visible], [moved] = reordered.splice(from, 1);
    reordered.splice(to, 0, moved);
    const positions = new Map(reordered.map((q,index) => [q.id,index+1]));
    setQuestions(normalizedAllQuestions.map(q => positions.has(q.id) ? {...q,[scopeKey]:positions.get(q.id)} : q));
  };

  const sectionTabScope = activeSectionTab === 'central' ? 'central' : activeSectionTab === 'surgery' ? 'surgery' : 'pharmacists';
  const visibleSections = sections.filter(s => activeSectionTab === 'pharmacist' ? s.scope === 'pharmacists' : s.scope !== 'pharmacists' && (!s.scope || s.scope === 'both' || s.scope === sectionTabScope)).sort((a,b) => Number(a[activeSectionTab === 'central' ? 'orderCentral' : activeSectionTab === 'surgery' ? 'orderSurgery' : 'orderPharmacist'] ?? 999999) - Number(b[activeSectionTab === 'central' ? 'orderCentral' : activeSectionTab === 'surgery' ? 'orderSurgery' : 'orderPharmacist'] ?? 999999));
  const reorderSections = (draggedId, targetId) => {
    if (!draggedId || !targetId || draggedId === targetId) return;
    const orderKey = activeSectionTab === 'central' ? 'orderCentral' : activeSectionTab === 'surgery' ? 'orderSurgery' : 'orderPharmacist';
    const from = visibleSections.findIndex(s => s.id === draggedId), to = visibleSections.findIndex(s => s.id === targetId);
    if (from < 0 || to < 0) return;
    const reordered = [...visibleSections], [moved] = reordered.splice(from, 1);
    reordered.splice(to, 0, moved);
    const positions = new Map(reordered.map((s,index) => [s.id,index+1]));
    setSections(sections.map(s => positions.has(s.id) ? {...s,[orderKey]:positions.get(s.id)} : s));
  };

  const addSection = () => {
    if (!title.trim() || !field.trim()) return;
    const labels = field
      .split(',')
      .map(x => x.trim())
      .filter(Boolean);
    setSections([
      ...sections,
      {
        id: uid(),
        title: title.trim(),
        scope: activeSectionTab === 'pharmacist' ? 'pharmacists' : scope,
        alertOnZero: alertZero,
        alertOnDivergence: alertDivergence,
        fields: labels.map(label => ({
          id: uid(),
          label,
          type,
          requiredByShift: { diurno: requiredDay, noturno: requiredNight }
        }))
      }
    ]);
    setTitle('');
    setField('');
    setScope(activeSectionTab === 'central' ? 'central' : activeSectionTab === 'pharmacist' ? 'pharmacists' : 'surgery');
    setRequiredDay(false);
    setRequiredNight(false);
    setAlertZero(false);
    setAlertDivergence(false);
  };

  const beginEdit = s => {
    setEditing(s.id);
    setEditTitle(s.title);
    setEditFields(s.fields.map(f => f.label).join(', '));
    setEditRequiredDay(s.fields.some(f => f.requiredByShift?.diurno));
    setEditRequiredNight(s.fields.some(f => f.requiredByShift?.noturno));
    setEditZero(!!s.alertOnZero);
    setEditDivergence(!!s.alertOnDivergence);
    setEditScope(s.scope || 'surgery');
  };

  const saveEdit = () => {
    if (!editTitle.trim() || !editFields.trim()) return;
    const labels = editFields
      .split(',')
      .map(x => x.trim())
      .filter(Boolean);
    setSections(
      sections.map(s =>
        s.id !== editing
          ? s
          : {
              ...s,
              title: editTitle.trim(),
              scope: editScope,
              alertOnZero: editZero,
              alertOnDivergence: editDivergence,
              fields: labels.map((label, i) => {
                const old = s.fields[i];
                return {
                  ...(old || {}),
                  id: old?.id || uid(),
                  label,
                  type: old?.type || 'number',
                  requiredByShift: { diurno: editRequiredDay, noturno: editRequiredNight }
                };
              })
            }
      )
    );
    setEditing(null);
  };

  const addAuxQuestion = () => {
    if (!qTitle.trim()) return;
    const created = normalizeQuestionItem({
      id: uid(),
      title: qTitle.trim(),
      audience: 'auxiliary',
      scope: qScope === 'pharmacists' ? 'surgery' : qScope,
      responseType: 'boolean',
      type: 'choice',
      options: qOptions
        .split(',')
        .map(x => x.trim())
        .filter(Boolean),
      requiredByShift: { diurno: qDay, noturno: qNight }
    });
    setQuestions([...normalizedAllQuestions, created], {
      operation: 'CRIAÇÃO',
      question: created
    });
    setQTitle('');
    setQScope(auxiliaryTabScope);
  };

  const beginEditAuxQuestion = q => {
    setEditingQuestion(q.id);
    setEditQTitle(q.title);
    setEditQOptions((q.options || []).join(','));
    setEditQDay(!!q.requiredByShift?.diurno);
    setEditQNight(!!q.requiredByShift?.noturno);
    setEditQScope(q.scope && q.scope !== 'pharmacists' ? q.scope : 'surgery');
  };

  const saveEditAuxQuestion = () => {
    if (!editQTitle.trim()) return;
    const prev = normalizedAllQuestions.find(q => q.id === editingQuestion);
    let updatedItem = null;
    const nextList = normalizedAllQuestions.map(q => {
      if (q.id !== editingQuestion) return q;
      updatedItem = normalizeQuestionItem({
        ...q,
        title: editQTitle.trim(),
        audience: 'auxiliary',
        scope: editQScope === 'pharmacists' ? 'surgery' : editQScope,
        responseType: 'boolean',
        type: 'choice',
        options: editQOptions
          .split(',')
          .map(x => x.trim())
          .filter(Boolean),
        requiredByShift: { diurno: editQDay, noturno: editQNight }
      });
      return updatedItem;
    });
    setQuestions(nextList, {
      operation: 'EDIÇÃO',
      question: updatedItem,
      previousQuestion: prev
    });
    setEditingQuestion(null);
  };

  const deleteAuxQuestion = q => {
    const nextList = normalizedAllQuestions.filter(x => x.id !== q.id);
    setQuestions(nextList, {
      operation: 'EXCLUSÃO',
      previousQuestion: q
    });
    if (editingQuestion === q.id) setEditingQuestion(null);
  };

  const addPharmacistQuestion = () => {
    if (!pqTitle.trim()) return;
    const isText = pqFormat === 'text';
    const created = normalizeQuestionItem({
      id: uid(),
      title: pqTitle.trim(),
      audience: 'pharmacist',
      scope: 'pharmacists',
      responseType: isText ? 'text' : 'boolean',
      type: isText ? 'text' : 'choice',
      options: isText ? [] : ['Sim', 'Não'],
      justificationByAnswer: {
        sim: { enabled: !isText && pqJustificationSim, required: !isText && pqJustificationSim && pqJustificationSimRequired },
        nao: { enabled: !isText && pqJustificationNao, required: !isText && pqJustificationNao && pqJustificationNaoRequired }
      },
      requiredByShift: { diurno: pqDay, noturno: pqNight }
    });
    setQuestions([...normalizedAllQuestions, created], {
      operation: 'CRIAÇÃO',
      question: created
    });
    setPqTitle('');
    setPqFormat('boolean');
    setPqJustificationSim(false);
    setPqJustificationSimRequired(false);
    setPqJustificationNao(false);
    setPqJustificationNaoRequired(false);
    setPqDay(false);
    setPqNight(false);
  };

  const beginEditPharmacistQuestion = q => {
    setEditingPqId(q.id);
    setEditPqTitle(q.title);
    setEditPqFormat(q.responseType === 'text' || q.type === 'text' ? 'text' : 'boolean');
    setEditPqJustificationSim(!!q.justificationByAnswer?.sim?.enabled);
    setEditPqJustificationSimRequired(!!q.justificationByAnswer?.sim?.required);
    setEditPqJustificationNao(!!q.justificationByAnswer?.nao?.enabled);
    setEditPqJustificationNaoRequired(!!q.justificationByAnswer?.nao?.required);
    setEditPqDay(!!q.requiredByShift?.diurno);
    setEditPqNight(!!q.requiredByShift?.noturno);
  };

  const saveEditPharmacistQuestion = () => {
    if (!editPqTitle.trim()) return;
    const prev = normalizedAllQuestions.find(q => q.id === editingPqId);
    const isText = editPqFormat === 'text';
    let updatedItem = null;
    const nextList = normalizedAllQuestions.map(q => {
      if (q.id !== editingPqId) return q;
      updatedItem = normalizeQuestionItem({
        ...q,
        title: editPqTitle.trim(),
        audience: 'pharmacist',
        scope: 'pharmacists',
        responseType: isText ? 'text' : 'boolean',
        type: isText ? 'text' : 'choice',
        options: isText ? [] : ['Sim', 'Não'],
        justificationByAnswer: {
          sim: { enabled: !isText && editPqJustificationSim, required: !isText && editPqJustificationSim && editPqJustificationSimRequired },
          nao: { enabled: !isText && editPqJustificationNao, required: !isText && editPqJustificationNao && editPqJustificationNaoRequired }
        },
        requiredByShift: { diurno: editPqDay, noturno: editPqNight }
      });
      return updatedItem;
    });
    setQuestions(nextList, {
      operation: 'EDIÇÃO',
      question: updatedItem,
      previousQuestion: prev
    });
    setEditingPqId(null);
  };

  const deletePharmacistQuestion = q => {
    const nextList = normalizedAllQuestions.filter(x => x.id !== q.id);
    setQuestions(nextList, {
      operation: 'EXCLUSÃO',
      previousQuestion: q
    });
    if (editingPqId === q.id) setEditingPqId(null);
  };

  const clearAllPharmacistQuestions = () => {
    if (!pharmacistQuestions.length) return;
    if (
      !window.confirm(
        'Deseja excluir todas as Perguntas para Farmacêuticos? A lista ficará vazia e as perguntas dos auxiliares não serão afetadas.'
      )
    ) {
      return;
    }
    const removedList = [...pharmacistQuestions];
    const remaining = normalizedAllQuestions.filter(q => q.audience !== 'pharmacist');
    setQuestions(remaining);
    removedList.forEach(item => {
      recordQuestionAuditFromChild?.({ operation: 'EXCLUSÃO', previousQuestion: item });
    });
  };

  return (
    <>
      <Heading
        eyebrow="GESTÃO"
        title="Gestão de perguntas e configurações"
        description="Administre separadamente Perguntas para Auxiliares e Perguntas para Farmacêuticos, com auditoria automática."
      />
      <div className="settings-grid">
        <section className="panel form-panel">
          <div className="question-management-tabs" role="tablist" aria-label="Grupos de conferência">
            <button type="button" role="tab" aria-selected={activeSectionTab === 'central'} className={activeSectionTab === 'central' ? 'active' : ''} onClick={() => { setActiveSectionTab('central'); setScope('central'); }}>Grupos Farmácia Central</button>
            <button type="button" role="tab" aria-selected={activeSectionTab === 'surgery'} className={activeSectionTab === 'surgery' ? 'active' : ''} onClick={() => { setActiveSectionTab('surgery'); setScope('surgery'); }}>Grupos Farmácia CCO</button>
            <button type="button" role="tab" aria-selected={activeSectionTab === 'pharmacist'} className={activeSectionTab === 'pharmacist' ? 'active' : ''} onClick={() => { setActiveSectionTab('pharmacist'); setScope('pharmacists'); }}>Grupos Farmacêuticos</button>
          </div>
          <h2>{activeSectionTab === 'central' ? 'Grupos de conferência — Farmácia Central' : activeSectionTab === 'surgery' ? 'Grupos de conferência — Farmácia CCO' : 'Grupos de conferência — Farmacêuticos'}</h2>
          <p className="muted">
            Edite nomes e campos existentes ou adicione novos grupos. Separe vários campos por
            vírgula.
          </p>
          <div className="stack-list">
            {visibleSections
              .map((s, index) => (
                <div className="config-item question-sort-item" key={s.id} draggable onDragStart={() => setDraggedSectionId(s.id)} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); reorderSections(draggedSectionId, s.id); setDraggedSectionId(null); }} onDragEnd={() => setDraggedSectionId(null)}>
                  <span className="question-order-grip" title="Arraste para reorganizar"><GripVertical size={17} /></span>
                  <span className="question-order-number">{index + 1}</span>
                  <div>
                    <b>{s.title}</b>
                    <small>
                      {(s.scope === 'pharmacists' ? 'Farmacêuticos' : unitLabel(s.scope || 'surgery'))} · {s.fields.map(f => f.label).join(' · ')}
                      {s.alertOnZero ? ' · alerta de zerado' : ''}
                      {s.alertOnDivergence ? ' · alerta de divergência' : ''}
                    </small>
                  </div>
                  <div className="action-group">
                    <button
                      className="icon-action"
                      title="Editar grupo"
                      onClick={() => beginEdit(s)}
                    >
                      <Pencil size={16} />
                    </button>
                    <button
                      className="icon-action danger"
                      title="Excluir grupo"
                      onClick={() => setSections(sections.filter(x => x.id !== s.id))}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              ))}
          </div>
          {editing && (
            <div className="add-box edit-box">
              <h3>Editar grupo</h3>
              <Field label="Nome do grupo">
                <input value={editTitle} onChange={e => setEditTitle(e.target.value)} />
              </Field>
              <Field label="Aplicar em">
                <select value={editScope} onChange={e => setEditScope(e.target.value)}>
                  <option value="surgery">Farmácia CCO (Centro Cirúrgico)</option>
                  <option value="central">Farmácia Central</option>
                  <option value="both">As duas unidades</option>
                  <option value="pharmacists">Farmacêuticos</option>
                </select>
              </Field>
              <Field label="Campos (separados por vírgula)">
                <input
                  value={editFields}
                  onChange={e => setEditFields(e.target.value)}
                  placeholder="Ex.: Sistema, Físico"
                />
              </Field>
              <div className="check-row">
                <label>
                  <input
                    type="checkbox"
                    checked={editRequiredDay}
                    onChange={e => setEditRequiredDay(e.target.checked)}
                  />{' '}
                  Obrigatório no diurno
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={editRequiredNight}
                    onChange={e => setEditRequiredNight(e.target.checked)}
                  />{' '}
                  Obrigatório no noturno
                </label>
              </div>
              <div className="alert-config">
                <b>Regras de alerta</b>
                <label>
                  <input
                    type="checkbox"
                    checked={editZero}
                    onChange={e => setEditZero(e.target.checked)}
                  />{' '}
                  Alertar quando o estoque físico estiver zerado
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={editDivergence}
                    onChange={e => setEditDivergence(e.target.checked)}
                  />{' '}
                  Alertar quando Sistema e Físico divergirem
                </label>
              </div>
              <div className="action-group">
                <button className="btn secondary" onClick={() => setEditing(null)}>
                  Cancelar
                </button>
                <button className="btn primary" onClick={saveEdit}>
                  <Save size={16} /> Salvar alterações
                </button>
              </div>
            </div>
          )}
          <div className="add-box">
            <h3>Adicionar grupo/campo</h3>
            <Field label="Nome do grupo">
              <input
                value={title}
                onChange={e => setTitle(e.target.value)}
                placeholder="Ex.: Misoprostol"
              />
            </Field>
            <Field label="Aplicar em">
              <select value={scope} onChange={e => setScope(e.target.value)}>
                <option value="surgery">Farmácia CCO (Centro Cirúrgico)</option>
                <option value="central">Farmácia Central</option>
                <option value="both">As duas unidades</option>
                <option value="pharmacists">Farmacêuticos</option>
              </select>
            </Field>
            <Field label="Nome do(s) campo(s)">
              <input
                value={field}
                onChange={e => setField(e.target.value)}
                placeholder="Ex.: Sistema, Físico"
              />
            </Field>
            <Field label="Tipo de resposta">
              <select value={type} onChange={e => setType(e.target.value)}>
                <option value="number">Quantidade</option>
                <option value="text">Texto</option>
              </select>
            </Field>
            <div className="check-row">
              <label>
                <input
                  type="checkbox"
                  checked={requiredDay}
                  onChange={e => setRequiredDay(e.target.checked)}
                />{' '}
                Obrigatório no diurno
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={requiredNight}
                  onChange={e => setRequiredNight(e.target.checked)}
                />{' '}
                Obrigatório no noturno
              </label>
            </div>
            <div className="alert-config">
              <b>Regras de alerta</b>
              <label>
                <input
                  type="checkbox"
                  checked={alertZero}
                  onChange={e => setAlertZero(e.target.checked)}
                />{' '}
                Alertar quando o estoque físico estiver zerado
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={alertDivergence}
                  onChange={e => setAlertDivergence(e.target.checked)}
                />{' '}
                Alertar quando Sistema e Físico divergirem
              </label>
              <small>Para divergência, use campos chamados “Sistema” e “Físico”.</small>
            </div>
            <button className="btn primary" onClick={addSection}>
              <Plus size={16} /> Adicionar grupo
            </button>
          </div>
        </section>

        <div className="wizard-stack">
          <div className="question-management-tabs" role="tablist" aria-label="Categorias de perguntas">
            <button type="button" role="tab" aria-selected={activeQuestionTab === 'central'} className={activeQuestionTab === 'central' ? 'active' : ''} onClick={() => { setActiveQuestionTab('central'); setQScope('central'); }}>Perguntas Farmácia Central</button>
            <button type="button" role="tab" aria-selected={activeQuestionTab === 'surgery'} className={activeQuestionTab === 'surgery' ? 'active' : ''} onClick={() => { setActiveQuestionTab('surgery'); setQScope('surgery'); }}>Perguntas Farmácia CCO</button>
            <button type="button" role="tab" aria-selected={activeQuestionTab === 'pharmacist'} className={activeQuestionTab === 'pharmacist' ? 'active' : ''} onClick={() => setActiveQuestionTab('pharmacist')}>Perguntas Farmacêuticos</button>
          </div>
          {/* PERGUNTAS POR UNIDADE E PERFIL */}
          {activeQuestionTab !== 'pharmacist' && <section className="panel form-panel">
            <h2>{activeQuestionTab === 'central' ? 'Perguntas da Farmácia Central' : 'Perguntas da Farmácia CCO'}</h2>
            <p className="muted">Perguntas dos auxiliares desta unidade. Itens marcados como “Ambas as farmácias” aparecem nas duas abas.</p>
            <div className="stack-list">
              {visibleAuxiliaryQuestions.length ? (
                visibleAuxiliaryQuestions.map((q,index) => (
                  <div className="config-item question-sort-item" key={q.id} draggable onDragStart={() => setDraggedQuestionId(q.id)} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); reorderQuestions(draggedQuestionId,q.id,auxiliaryTabScope); setDraggedQuestionId(null); }} onDragEnd={() => setDraggedQuestionId(null)}>
                    <span className="question-order-grip" title="Arraste para reorganizar"><GripVertical size={17} /></span>
                    <span className="question-order-number">{index+1}</span>
                    <div>
                      <b>{q.title}</b>
                      <small>
                        {unitLabel(q.scope || 'surgery')} · {q.options?.join(' · ')}
                      </small>
                    </div>
                    <div className="action-group">
                      <button
                        className="icon-action"
                        title="Editar pergunta de auxiliar"
                        onClick={() => beginEditAuxQuestion(q)}
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        className="icon-action danger"
                        title="Excluir pergunta de auxiliar"
                        onClick={() => deleteAuxQuestion(q)}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <p className="muted">Nenhuma pergunta cadastrada para esta farmácia.</p>
              )}
            </div>

            {editingQuestion && (
              <div className="add-box edit-box">
                <h3>Editar pergunta para Auxiliares</h3>
                <Field label="Enunciado">
                  <input value={editQTitle} onChange={e => setEditQTitle(e.target.value)} />
                </Field>
                <Field label="Aplicar em">
                  <select value={editQScope} onChange={e => setEditQScope(e.target.value)}>
                    <option value="surgery">Farmácia CCO (Centro Cirúrgico)</option>
                    <option value="central">Farmácia Central</option>
                    <option value="both">As duas unidades</option>
                  </select>
                </Field>
                <Field label="Opções (separadas por vírgula)">
                  <input
                    value={editQOptions}
                    onChange={e => setEditQOptions(e.target.value)}
                  />
                </Field>
                <div className="check-row">
                  <label>
                    <input
                      type="checkbox"
                      checked={editQDay}
                      onChange={e => setEditQDay(e.target.checked)}
                    />{' '}
                    Obrigatória no diurno
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={editQNight}
                      onChange={e => setEditQNight(e.target.checked)}
                    />{' '}
                    Obrigatória no noturno
                  </label>
                </div>
                <div className="action-group">
                  <button className="btn secondary" onClick={() => setEditingQuestion(null)}>
                    Cancelar
                  </button>
                  <button className="btn primary" onClick={saveEditAuxQuestion}>
                    <Save size={16} /> Salvar pergunta
                  </button>
                </div>
              </div>
            )}

            <div className="add-box">
              <h3>Adicionar pergunta para {activeQuestionTab === 'central' ? 'Farmácia Central' : 'Farmácia CCO'}</h3>
              <Field label="Enunciado">
                <input
                  value={qTitle}
                  onChange={e => setQTitle(e.target.value)}
                  placeholder="Ex.: O soro foi reposto?"
                />
              </Field>
              <Field label="Aplicar em">
                <select value={qScope} onChange={e => setQScope(e.target.value)}>
                  <option value="surgery">Farmácia CCO (Centro Cirúrgico)</option>
                  <option value="central">Farmácia Central</option>
                  <option value="both">As duas unidades</option>
                </select>
              </Field>
              <Field label="Opções (separadas por vírgula)">
                <input
                  value={qOptions}
                  onChange={e => setQOptions(e.target.value)}
                />
              </Field>
              <div className="check-row">
                <label>
                  <input
                    type="checkbox"
                    checked={qDay}
                    onChange={e => setQDay(e.target.checked)}
                  />{' '}
                  Obrigatória no diurno
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={qNight}
                    onChange={e => setQNight(e.target.checked)}
                  />{' '}
                  Obrigatória no noturno
                </label>
              </div>
              <button className="btn primary" onClick={addAuxQuestion}>
                <Plus size={16} /> Adicionar pergunta (Auxiliar)
              </button>
            </div>
          </section>}

          {/* PERGUNTAS PARA FARMACÊUTICOS */}
          {activeQuestionTab === 'pharmacist' && <section className="panel form-panel">
            <div className="panel-head">
              <div>
                <h2>Perguntas para Farmacêuticos</h2>
                <p className="muted">
                  Gerenciamento exclusivo e independente das perguntas da passagem farmacêutica.
                  Formatos: Sim ou Não ou Texto livre.
                </p>
              </div>
              {pharmacistQuestions.length > 0 && (
                <button
                  type="button"
                  className="btn ghost"
                  onClick={clearAllPharmacistQuestions}
                >
                  <Trash2 size={15} /> Excluir todas
                </button>
              )}
            </div>

            <div className="stack-list">
              {pharmacistQuestions.length ? (
                visiblePharmacistQuestions.map((q,index) => (
                  <div className="config-item question-sort-item" key={q.id} draggable onDragStart={() => setDraggedQuestionId(q.id)} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); reorderQuestions(draggedQuestionId,q.id,'pharmacist'); setDraggedQuestionId(null); }} onDragEnd={() => setDraggedQuestionId(null)}>
                    <span className="question-order-grip" title="Arraste para reorganizar"><GripVertical size={17} /></span>
                    <span className="question-order-number">{index+1}</span>
                    <div>
                      <b>{q.title}</b>
                      <small>
                        Farmacêuticos · Formato: <b>{questionResponseFormatLabel(q)}</b>
                        {q.requiredByShift?.diurno ? ' · Obrigatória (Diurno)' : ''}
                        {q.requiredByShift?.noturno ? ' · Obrigatória (Noturno)' : ''}
                        {q.justificationByAnswer?.sim?.enabled ? ` · Justificativa no Sim${q.justificationByAnswer.sim.required ? ' (obrigatória)' : ''}` : ''}
                        {q.justificationByAnswer?.nao?.enabled ? ` · Justificativa no Não${q.justificationByAnswer.nao.required ? ' (obrigatória)' : ''}` : ''}
                      </small>
                    </div>
                    <div className="action-group">
                      <button
                        className="icon-action"
                        title="Editar pergunta de farmacêutico"
                        onClick={() => beginEditPharmacistQuestion(q)}
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        className="icon-action danger"
                        title="Excluir pergunta de farmacêutico"
                        onClick={() => deletePharmacistQuestion(q)}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <div className="notice info compact">
                  Nenhuma pergunta cadastrada para Farmacêuticos. A lista está vazia e a passagem
                  do farmacêutico continuará avançando normalmente.
                </div>
              )}
            </div>

            {editingPqId && (
              <div className="add-box edit-box">
                <h3>Editar pergunta para Farmacêuticos</h3>
                <Field label="Enunciado da pergunta">
                  <input value={editPqTitle} onChange={e => setEditPqTitle(e.target.value)} />
                </Field>
                <Field label="Formato de resposta">
                  <select
                    value={editPqFormat}
                    onChange={e => setEditPqFormat(e.target.value)}
                  >
                    <option value="boolean">Sim ou Não</option>
                    <option value="text">Texto livre</option>
                  </select>
                </Field>
                {editPqFormat === 'boolean' && (
                  <div className="alert-config">
                    <b>Justificativa conforme a resposta</b>
                    <label>
                      <input type="checkbox" checked={editPqJustificationSim} onChange={e => setEditPqJustificationSim(e.target.checked)} />
                      {' '}Exibir justificativa quando responder Sim
                    </label>
                    {editPqJustificationSim && (
                      <label>
                        <input type="checkbox" checked={editPqJustificationSimRequired} onChange={e => setEditPqJustificationSimRequired(e.target.checked)} />
                        {' '}Tornar justificativa do Sim obrigatória
                      </label>
                    )}
                    <label>
                      <input type="checkbox" checked={editPqJustificationNao} onChange={e => setEditPqJustificationNao(e.target.checked)} />
                      {' '}Exibir justificativa quando responder Não
                    </label>
                    {editPqJustificationNao && (
                      <label>
                        <input type="checkbox" checked={editPqJustificationNaoRequired} onChange={e => setEditPqJustificationNaoRequired(e.target.checked)} />
                        {' '}Tornar justificativa do Não obrigatória
                      </label>
                    )}
                  </div>
                )}
                <div className="check-row">
                  <label>
                    <input
                      type="checkbox"
                      checked={editPqDay}
                      onChange={e => setEditPqDay(e.target.checked)}
                    />{' '}
                    Obrigatória no diurno
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={editPqNight}
                      onChange={e => setEditPqNight(e.target.checked)}
                    />{' '}
                    Obrigatória no noturno
                  </label>
                </div>
                <div className="action-group">
                  <button className="btn secondary" onClick={() => setEditingPqId(null)}>
                    Cancelar
                  </button>
                  <button className="btn primary" onClick={saveEditPharmacistQuestion}>
                    <Save size={16} /> Salvar pergunta farmacêutica
                  </button>
                </div>
              </div>
            )}

            <div className="add-box">
              <h3>Nova pergunta para Farmacêuticos</h3>
              <Field label="Enunciado da pergunta">
                <input
                  value={pqTitle}
                  onChange={e => setPqTitle(e.target.value)}
                  placeholder="Ex.: Houve conferência de psicotrópicos e controle especial?"
                />
              </Field>
              <Field label="Formato de resposta">
                <select value={pqFormat} onChange={e => setPqFormat(e.target.value)}>
                  <option value="boolean">Sim ou Não</option>
                  <option value="text">Texto livre</option>
                </select>
              </Field>
              {pqFormat === 'boolean' && (
                <div className="alert-config">
                  <b>Justificativa conforme a resposta</b>
                  <label>
                    <input type="checkbox" checked={pqJustificationSim} onChange={e => setPqJustificationSim(e.target.checked)} />
                    {' '}Exibir justificativa quando responder Sim
                  </label>
                  {pqJustificationSim && (
                    <label>
                      <input type="checkbox" checked={pqJustificationSimRequired} onChange={e => setPqJustificationSimRequired(e.target.checked)} />
                      {' '}Tornar justificativa do Sim obrigatória
                    </label>
                  )}
                  <label>
                    <input type="checkbox" checked={pqJustificationNao} onChange={e => setPqJustificationNao(e.target.checked)} />
                    {' '}Exibir justificativa quando responder Não
                  </label>
                  {pqJustificationNao && (
                    <label>
                      <input type="checkbox" checked={pqJustificationNaoRequired} onChange={e => setPqJustificationNaoRequired(e.target.checked)} />
                      {' '}Tornar justificativa do Não obrigatória
                    </label>
                  )}
                </div>
              )}
              <div className="check-row">
                <label>
                  <input
                    type="checkbox"
                    checked={pqDay}
                    onChange={e => setPqDay(e.target.checked)}
                  />{' '}
                  Obrigatória no diurno
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={pqNight}
                    onChange={e => setPqNight(e.target.checked)}
                  />{' '}
                  Obrigatória no noturno
                </label>
              </div>
              <button className="btn primary" onClick={addPharmacistQuestion}>
                <Plus size={16} /> Adicionar pergunta (Farmacêutico)
              </button>
            </div>
          </section>}
        </div>
      </div>

      <div className="notice info">
        <Cog size={18} />
        <div>
          <b>Sincronização e auditoria com Supabase</b>
          <span>
            {cloudConnected
              ? 'Perguntas separadas por público, snapshots históricos e eventos de auditoria sincronizados com o Supabase.'
              : 'Alterações salvas localmente e prontas para sincronizar quando o Supabase estiver conectado.'}
          </span>
        </div>
      </div>
    </>
  );
}

function UsersPage({ users, setUsers, current }) {
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [role, setRole] = useState('assistant');
  const [error, setError] = useState('');

  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [editRole, setEditRole] = useState('assistant');
  const [editBirthDate, setEditBirthDate] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [editError, setEditError] = useState('');

  const add = () => {
    if (!name.trim() || !username.trim() || password.length < 6) {
      setError('Informe nome, usuário e senha com pelo menos 6 caracteres.');
      return;
    }
    if (users.some(u => u.username.toLowerCase() === username.trim().toLowerCase())) {
      setError('Este usuário já existe.');
      return;
    }
    setUsers([
      ...users,
      {
        id: uid(),
        name: name.trim(),
        username: username.trim(),
        password,
        birthDate: birthDate || null,
        role,
        active: true,
        mustChangePassword: password === UNIVERSAL_RESET_PASSWORD
      }
    ]);
    setName('');
    setUsername('');
    setPassword('');
    setError('');
  };

  const beginEditUser = u => {
    setEditingId(u.id);
    setEditName(u.name);
    setEditUsername(u.username);
    setEditRole(u.role);
    setEditBirthDate(u.birthDate || '');
    setEditActive(!!u.active);
    setEditError('');
  };

  const saveEditUser = () => {
    if (!editName.trim() || !editUsername.trim()) {
      setEditError('Informe o nome completo e o nome de usuário.');
      return;
    }
    const normalized = editUsername.trim().toLowerCase();
    const conflict = users.some(
      u => u.id !== editingId && u.username.toLowerCase() === normalized
    );
    if (conflict) {
      setEditError('Já existe outro usuário com esse nome de login.');
      return;
    }
    setUsers(
      users.map(u => {
        if (u.id !== editingId) return u;
        const isMainAdmin = u.id === 'u-admin';
        return {
          ...u,
          name: editName.trim(),
          username: isMainAdmin ? 'admin' : editUsername.trim(),
          role: isMainAdmin ? 'admin' : editRole,
          birthDate: editBirthDate || null,
          active: u.id === current.id ? true : editActive
        };
      })
    );
    setEditingId(null);
    setEditError('');
  };

  const resetToUniversal = u => {
    const ok = window.confirm(
      `Resetar a senha de ${u.name} (@${u.username}) para a senha universal (${UNIVERSAL_RESET_PASSWORD})? O colaborador precisará trocar e confirmar a nova senha no próximo acesso.`
    );
    if (!ok) return;
    setUsers(
      users.map(x =>
        x.id === u.id
          ? { ...x, password: UNIVERSAL_RESET_PASSWORD, mustChangePassword: true }
          : x
      )
    );
    alert(
      `Senha resetada para "${UNIVERSAL_RESET_PASSWORD}". Peça para ${u.name} entrar com seu login e essa senha para cadastrar a nova senha em duas etapas.`
    );
  };

  return (
    <>
      <Heading
        eyebrow="CONTROLE DE ACESSO"
        title="Usuários e acessos"
        description={`Cadastre, edite contas e aplique reset com senha universal (${UNIVERSAL_RESET_PASSWORD}).`}
      />
      <div className="settings-grid">
        <section className="panel form-panel">
          <h2>Novo usuário</h2>
          <div className="field-grid">
            <Field label="Nome completo">
              <input
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="Nome do funcionário"
              />
            </Field>
            <Field label="Nome de usuário">
              <input
                value={username}
                onChange={e => setUsername(e.target.value)}
                placeholder="Ex.: joao.silva"
              />
            </Field>
            <Field label="Senha inicial">
              <input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="Mínimo de 6 caracteres"
              />
            </Field>
            <Field label="Data de aniversário (opcional)">
              <input type="date" value={birthDate} onChange={e => setBirthDate(e.target.value)} />
            </Field>
            <Field label="Perfil">
              <select value={role} onChange={e => setRole(e.target.value)}>
                <option value="assistant">Auxiliar</option>
                <option value="pharmacist">Farmacêutico</option>
                {current.role === 'admin' && <option value="admin">Administrador</option>}
              </select>
            </Field>
          </div>
          {error && <div className="error-msg">{error}</div>}
          <button className="btn primary" onClick={add}>
            <Plus size={16} /> Cadastrar usuário
          </button>

          {editingId && (
            <div className="add-box edit-box">
              <h3>Editar usuário</h3>
              <Field label="Nome completo">
                <input value={editName} onChange={e => setEditName(e.target.value)} />
              </Field>
              <Field label="Nome de usuário">
                <input
                  value={editUsername}
                  disabled={editingId === 'u-admin'}
                  onChange={e => setEditUsername(e.target.value)}
                />
              </Field>
              <Field label="Data de aniversário (opcional)">
                <input type="date" value={editBirthDate} onChange={e => setEditBirthDate(e.target.value)} />
              </Field>
              <Field label="Perfil">
                <select
                  value={editRole}
                  disabled={editingId === 'u-admin'}
                  onChange={e => setEditRole(e.target.value)}
                >
                  <option value="assistant">Auxiliar</option>
                  <option value="pharmacist">Farmacêutico</option>
                  {current.role === 'admin' && <option value="admin">Administrador</option>}
                </select>
              </Field>
              <div className="check-row">
                <label>
                  <input
                    type="checkbox"
                    checked={editActive}
                    disabled={editingId === current.id}
                    onChange={e => setEditActive(e.target.checked)}
                  />{' '}
                  Usuário ativo
                </label>
              </div>
              {editError && <div className="error-msg">{editError}</div>}
              <div className="action-group">
                <button className="btn secondary" onClick={() => setEditingId(null)}>
                  Cancelar
                </button>
                <button className="btn primary" onClick={saveEditUser}>
                  <Save size={16} /> Salvar alterações
                </button>
              </div>
            </div>
          )}
        </section>

        <section className="panel form-panel">
          <h2>Contas cadastradas</h2>
          <div className="stack-list">
            {users.map(u => (
              <div className="config-item" key={u.id}>
                <div>
                  <b>{u.name}</b>
                  <small>
                    @{u.username} · {roleLabel(u.role)} · {u.active ? 'Ativo' : 'Inativo'}
                    {u.mustChangePassword ? ' · Aguardando troca de senha' : ''}
                  </small>
                </div>
                <div className="action-group">
                  <button
                    className="icon-action"
                    title="Editar usuário"
                    onClick={() => beginEditUser(u)}
                  >
                    <Pencil size={16} />
                  </button>
                  <button
                    className="icon-action"
                    title={`Resetar para senha universal (${UNIVERSAL_RESET_PASSWORD})`}
                    onClick={() => resetToUniversal(u)}
                  >
                    <KeyRound size={16} />
                  </button>
                  <button
                    className="icon-action"
                    title="Ativar/desativar"
                    disabled={u.id === current.id}
                    onClick={() =>
                      setUsers(users.map(x => (x.id === u.id ? { ...x, active: !x.active } : x)))
                    }
                  >
                    {u.active ? <LockKeyhole size={16} /> : <CheckCircle2 size={16} />}
                  </button>
                  {u.id !== 'u-admin' && (
                    <button
                      className="icon-action danger"
                      title="Excluir usuário"
                      onClick={() => {
                        if (window.confirm('Excluir este usuário?')) {
                          setUsers(users.filter(x => x.id !== u.id));
                        }
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
      <div className="notice info">
        <ShieldCheck size={18} />
        <div>
          <b>Importante sobre esta versão</b>
          <span>
            As contas são armazenadas na tabela de usuários do Supabase e espelhadas neste
            navegador. Não use senhas reais nem considere estas assinaturas como identificação legal.
          </span>
        </div>
      </div>
    </>
  );
}

function Audit({
  records,
  events = [],
  onOpen,
  isAdmin = false,
  onResetPassages,
  onResetAudit,
  onResetNotices,
  onResetHomologation
}) {
  const questionAuditEvents = events.filter(e => e?.entityType === 'question');
  const otherAuditEvents = events.filter(e => e?.entityType !== 'question');

  const runResetPassages = () => {
    if (!isAdmin) return;
    const typed = prompt('Para resetar apenas as passagens, digite RESETAR:');
    if (typed !== 'RESETAR') return;
    if (
      !window.confirm(
        'Confirma limpar todas as passagens? Os usuários cadastrados e o Caderno de Perdas serão mantidos.'
      )
    ) {
      return;
    }
    onResetPassages?.();
  };

  const runResetAudit = () => {
    if (!isAdmin) return;
    const typed = prompt('Para zerar apenas a auditoria operacional, digite RESETAR:');
    if (typed !== 'RESETAR') return;
    if (!window.confirm('Confirma zerar o histórico de eventos operacionais da auditoria?')) {
      return;
    }
    onResetAudit?.();
  };

  const runResetNotices = () => {
    if (!isAdmin) return;
    const typed = prompt('Para resetar todos os avisos do quadro, digite RESETAR:');
    if (typed !== 'RESETAR') return;
    if (
      !window.confirm(
        'Confirma limpar todos os avisos publicados no quadro (inclusive avisos de teste)? Usuários e Caderno de Perdas serão mantidos.'
      )
    ) {
      return;
    }
    onResetNotices?.();
  };

  const runResetHomologation = () => {
    if (!isAdmin) return;
    const typed = prompt('Para resetar passagens e auditoria da homologação, digite RESETAR:');
    if (typed !== 'RESETAR') return;
    if (
      !window.confirm(
        'Confirma limpar passagens e auditoria para iniciar a operação real? Usuários cadastrados e Caderno de Perdas serão mantidos.'
      )
    ) {
      return;
    }
    onResetHomologation?.();
  };

  return (
    <>
      <Heading
        eyebrow="RASTREABILIDADE"
        title="Auditoria"
        description="Consulte auditoria de perguntas, passagens, operações administrativas e controles pós-homologação."
        action={
          isAdmin ? (
            <div className="action-group" style={{ flexWrap: 'wrap' }}>
              <button className="btn secondary" type="button" onClick={runResetAudit}>
                <RotateCcw size={15} /> Resetar auditoria
              </button>
              <button className="btn secondary" type="button" onClick={runResetPassages}>
                <RotateCcw size={15} /> Resetar passagens
              </button>
              <button className="btn secondary" type="button" onClick={runResetNotices}>
                <RotateCcw size={15} /> Resetar avisos do quadro
              </button>
              <button className="btn danger" type="button" onClick={runResetHomologation}>
                <RotateCcw size={15} /> Resetar homologação
              </button>
            </div>
          ) : null
        }
      />

      <section className="panel">
        <h2>Auditoria de alterações de perguntas</h2>
        <p className="muted">
          Registros imutáveis de CRIAÇÃO, EDIÇÃO e EXCLUSÃO (preservados mesmo após excluir
          perguntas).
        </p>
        {questionAuditEvents.length ? (
          <div className="stack-list">
            {questionAuditEvents.map(ev => (
              <div className="config-item" key={ev.id}>
                <div>
                  <b>
                    {ev.operation || 'OPERAÇÃO'} · Categoria: {ev.category || '—'}
                  </b>
                  <small>
                    Responsável: <b>{ev.actorName || ev.actor}</b> (@{ev.actorUsername || '—'}{' '}
                    · ID: {ev.actorId || '—'}) · Data: {ev.operationDate || dateBR(ev.at?.slice(0, 10))}{' '}
                    · Hora: {ev.operationTime || timeBR(ev.at)}
                  </small>
                  {ev.operation === 'CRIAÇÃO' && (
                    <small>
                      Pergunta criada: &ldquo;{ev.newContent?.title || ev.questionTitle}&rdquo; (
                      {ev.newContent?.responseType || 'Sim ou Não'})
                    </small>
                  )}
                  {ev.operation === 'EDIÇÃO' && (
                    <small>
                      Anterior: &ldquo;{ev.previousContent?.title || ''}&rdquo; (
                      {ev.previousContent?.responseType || ''}) → Novo: &ldquo;
                      {ev.newContent?.title || ''}&rdquo; ({ev.newContent?.responseType || ''})
                    </small>
                  )}
                  {ev.operation === 'EXCLUSÃO' && (
                    <small>
                      Conteúdo excluído: &ldquo;
                      {ev.deletedContent?.title || ev.questionTitle}&rdquo; (
                      {ev.deletedContent?.responseType || ''})
                    </small>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted">Nenhuma alteração de pergunta registrada na auditoria ainda.</p>
        )}
      </section>

      <section className="panel">
        <h2>Passagens</h2>
        {records.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Unidade / Setor</th>
                  <th>Turno</th>
                  <th>Tipo</th>
                  <th>Passado por</th>
                  <th>Recebido por</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {records.map(r => (
                  <tr key={r.id}>
                    <td>{dateBR(r.date)}</td>
                    <td>{unitLabel(r.unit || 'surgery')}</td>
                    <td>{r.shift}</td>
                    <td>
                      {r.passageKind === 'pharmacist' ? 'Farmacêutico' : 'Auxiliar'}
                    </td>
                    <td>{r.signature?.name || r.createdBy}</td>
                    <td>{r.receipt?.name || '—'}</td>
                    <td>
                      <Status status={r.status} />
                    </td>
                    <td>
                      <button className="text-btn" onClick={() => onOpen(r)}>
                        Consultar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            icon={<Eye />}
            title="Sem passagens para auditar"
            text="As passagens criadas aparecerão aqui."
          />
        )}
      </section>

      <section className="panel">
        <h2>Operações administrativas</h2>
        {otherAuditEvents.length ? (
          <div className="stack-list">
            {otherAuditEvents.map(e => (
              <div className="config-item" key={e.id}>
                <div>
                  <b>{e.action}</b>
                  <small>{e.details}</small>
                  <small>
                    {e.actor} · {new Date(e.at).toLocaleString('pt-BR')}
                  </small>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted">Nenhuma operação administrativa registrada.</p>
        )}
      </section>
    </>
  );
}