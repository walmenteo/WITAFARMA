export const STORAGE_KEYS = {
  records: 'pp_records_v1',
  sections: 'pp_sections_v1',
  questions: 'pp_questions_v1'
};

export function readStorage(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

export function writeStorage(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

export function formatDate(value) {
  if (!value) return '—';
  const [year, month, day] = value.split('-');
  return `${day}/${month}/${year}`;
}

export function buildSummary(record, sections, questions) {
  const lines = [
    `PASSAGEM DE PLANTÃO — FARMÁCIA HOSPITALAR`,
    `Data: ${formatDate(record.date)} | Turno: ${record.shift || 'Não informado'}`,
    `Pedido: ${record.requestNumber || 'Não informado'} | Tipo: ${record.requestType || 'Não informado'}`,
    '',
    'CONFERÊNCIAS'
  ];
  sections.forEach(section => {
    const values = record.values?.[section.id] || {};
    const details = section.fields.map(field => `${field.label}: ${values[field.id] ?? 'Não informado'}`).join(' | ');
    lines.push(`• ${section.title}: ${details}`);
  });
  lines.push('', 'REPOSIÇÃO E OBSERVAÇÕES');
  questions.forEach(q => lines.push(`• ${q.title}: ${record.answers?.[q.id] || 'Não informado'}`));
  lines.push(`• Observações: ${record.notes || 'Sem observações.'}`);
  lines.push('', `PASSOU O PLANTÃO: ${record.createdBy || 'Não identificado'}`);
  lines.push(`RECEBIMENTO: ${record.receivedBy || 'Aguardando confirmação'}`);
  return lines.join('\n');
}
