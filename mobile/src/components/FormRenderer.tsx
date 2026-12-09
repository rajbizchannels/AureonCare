import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { AlertTriangle, Check, Circle, CircleDot, Pill, Plus, Shield, Square, SquareCheck, X } from 'lucide-react-native';
import { SignaturePad } from '@/components/SignaturePad';
import {
  isSupported, isVisible, labelOf, medicationLabel, medicationList, optionLabel, optionValue, scaleRange, sections,
  type FormData, type FormField,
} from '@/lib/forms';

type MedicationRow = Parameters<typeof medicationLabel>[0];
type Payer = { id: string; name: string; payer_id?: string | null };

/** Current medications: chips, catalogue search and typed medicines (as on the web). */
const MedicationListInput: React.FC<{
  value: unknown; onChange: (list: string[]) => void; label: string; readOnly: boolean; invalid: boolean;
  search?: (q: string) => Promise<MedicationRow[]>;
}> = ({ value, onChange, label, readOnly, invalid, search }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const list = medicationList(value);
  const [text, setText] = useState('');
  const [found, setFound] = useState<string[]>([]);
  const searchRef = useRef(search);
  searchRef.current = search;
  const taken = list.map((x) => x.toLowerCase()).join('\n');
  useEffect(() => {
    const q = text.trim();
    if (!searchRef.current || q.length < 2) { setFound([]); return undefined; }
    let alive = true;
    const h = setTimeout(() => {
      searchRef.current?.(q).then((rows) => {
        if (!alive) return;
        const have = new Set(taken ? taken.split('\n') : []);
        setFound([...new Set((rows ?? []).map(medicationLabel).filter((n) => n && !have.has(n.toLowerCase())))].slice(0, 8));
      }).catch(() => { if (alive) setFound([]); });
    }, 300);
    return () => { alive = false; clearTimeout(h); };
  }, [text, taken]);
  const add = (name: string) => {
    const n = name.trim();
    if (n && !list.some((x) => x.toLowerCase() === n.toLowerCase())) onChange([...list, n]);
    setText(''); setFound([]);
  };
  return (
    <View style={styles.medWrap}>
      <View style={styles.chips}>
        {list.map((m) => (
          <View key={m} style={styles.chip}>
            <Pill size={12} color={colors.accent} />
            <Text style={styles.chipText} numberOfLines={1}>{m}</Text>
            {!readOnly ? (
              <Pressable onPress={() => onChange(list.filter((x) => x !== m))} accessibilityRole="button" accessibilityLabel={`Remove ${m}`} hitSlop={8}>
                <X size={14} color={colors.textSecondary} />
              </Pressable>
            ) : null}
          </View>
        ))}
        {readOnly && !list.length ? <Text style={styles.help}>None listed</Text> : null}
      </View>
      {!readOnly ? (
        <>
          <View style={styles.addRow}>
            <TextInput
              value={text}
              onChangeText={setText}
              onSubmitEditing={() => add(text)}
              placeholder="Search or type a medicine"
              placeholderTextColor={colors.textMuted}
              accessibilityLabel={label}
              returnKeyType="done"
              style={[styles.input, styles.addInput, invalid && styles.inputError]}
            />
            <Pressable onPress={() => add(text)} disabled={!text.trim()} accessibilityRole="button" accessibilityLabel="Add medicine" style={styles.addBtn}>
              <Plus size={18} color={text.trim() ? colors.accent : colors.textMuted} />
            </Pressable>
          </View>
          {found.map((n) => (
            <Pressable key={n} onPress={() => add(n)} accessibilityRole="button" style={styles.option}>
              <Pill size={16} color={colors.accent} />
              <Text style={styles.optionText}>{n}</Text>
            </Pressable>
          ))}
        </>
      ) : null}
    </View>
  );
};

/** An insurance payer: the practice's list to pick from, or the name typed. */
const PayerInput: React.FC<{
  value: unknown; onChange: (name: string) => void; label: string; readOnly: boolean; invalid: boolean;
  loadPayers?: () => Promise<Payer[]>;
}> = ({ value, onChange, label, readOnly, invalid, loadPayers }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const text = value == null ? '' : String(value);
  const [payers, setPayers] = useState<Payer[]>([]);
  const [open, setOpen] = useState(false);
  const loadRef = useRef(loadPayers);
  loadRef.current = loadPayers;
  useEffect(() => {
    let alive = true;
    loadRef.current?.().then((rows) => { if (alive) setPayers((rows ?? []).filter((p) => p?.name)); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const q = text.trim().toLowerCase();
  const shown = payers.filter((p) => !q || p.name.toLowerCase().includes(q)).slice(0, 8);
  const exact = payers.some((p) => p.name.toLowerCase() === q);
  return (
    <View style={styles.medWrap}>
      <TextInput
        value={text}
        onChangeText={(t) => { onChange(t); setOpen(true); }}
        onFocus={() => setOpen(true)}
        editable={!readOnly}
        placeholder="Choose a payer or type one"
        placeholderTextColor={colors.textMuted}
        accessibilityLabel={label}
        style={[styles.input, invalid && styles.inputError]}
      />
      {open && !readOnly && !exact ? shown.map((p) => (
        <Pressable key={p.id} onPress={() => { onChange(p.name); setOpen(false); }} accessibilityRole="button" style={styles.option}>
          <Shield size={16} color={colors.accent} />
          <Text style={styles.optionText}>{p.name}</Text>
        </Pressable>
      )) : null}
      {open && !readOnly && q && !exact ? <Text style={styles.help}>Not listed? Your typed name is kept.</Text> : null}
    </View>
  );
};
import { radius, space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/**
 * Draws a form template on a phone or tablet — every field type the web renderer supports
 * (text, textarea, email, phone, number, date, select, radio, checkbox, checkboxes, scale,
 * signature, heading, paragraph, medication_list, payer), with sections, show-when conditions, role-visible fields
 * and translations. A type it does not know is SHOWN as unanswerable, never silently dropped.
 */
export const FormRenderer: React.FC<{
  fields: FormField[];
  data: FormData;
  onChange: (next: FormData) => void;
  role: string;
  errors?: Record<string, string>;
  language?: string;
  readOnly?: boolean;
  onDrawing?: (drawing: boolean) => void;
  /** medication_list: the catalogue search (portal or staff). Without it, typed medicines only. */
  searchMedications?: (q: string) => Promise<MedicationRow[]>;
  /** payer: the practice's payers. Without it, typed names only. */
  loadPayers?: () => Promise<Payer[]>;
}> = ({ fields, data, onChange, role, errors = {}, language = 'en', readOnly = false, onDrawing, searchMedications, loadPayers }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const set = (id: string, v: unknown) => { if (!readOnly) onChange({ ...data, [id]: v }); };

  const field = (f: FormField) => {
    if (!isVisible(f, data, role)) return null;
    const label = labelOf(f, language);
    if (!isSupported(f)) {
      return (
        <View key={f.id} style={styles.unsupported}>
          <AlertTriangle size={16} color={colors.warningText} />
          <Text style={styles.unsupportedText}>
            “{label}” cannot be answered here: this form asks for a “{String(f.type)}” field, which this version does not support. Please ask your practice to update the form.
          </Text>
        </View>
      );
    }
    if (f.type === 'heading') {
      return (
        <View key={f.id} style={styles.heading}>
          <Text style={styles.headingText}>{label}</Text>
          {f.helpText ? <Text style={styles.help}>{f.helpText}</Text> : null}
        </View>
      );
    }
    if (f.type === 'paragraph') return <Text key={f.id} style={styles.paragraph}>{label}</Text>;

    const v = data[f.id];
    const err = errors[f.id];
    const text = v === undefined || v === null ? '' : String(v);
    const input = (extra: Partial<React.ComponentProps<typeof TextInput>> = {}) => (
      <TextInput
        value={text}
        onChangeText={(t) => set(f.id, t)}
        editable={!readOnly}
        placeholder={f.placeholder ?? ''}
        placeholderTextColor={colors.textMuted}
        accessibilityLabel={label}
        style={[styles.input, err && styles.inputError]}
        {...extra}
      />
    );
    const opts = f.options ?? [];

    return (
      <View key={f.id} style={styles.field}>
        {f.type !== 'checkbox' ? (
          <Text style={styles.label}>{label}{f.required ? <Text style={styles.req}> *</Text> : null}</Text>
        ) : null}
        {f.helpText && f.type !== 'heading' ? <Text style={styles.help}>{f.helpText}</Text> : null}

        {f.type === 'text' ? input() : null}
        {f.type === 'email' ? input({ keyboardType: 'email-address', autoCapitalize: 'none', autoComplete: 'email', placeholder: f.placeholder ?? 'email@example.com' }) : null}
        {f.type === 'phone' ? input({ keyboardType: 'phone-pad', autoComplete: 'tel' }) : null}
        {f.type === 'number' ? input({ keyboardType: 'numeric' }) : null}
        {f.type === 'date' ? input({ placeholder: 'YYYY-MM-DD', autoCapitalize: 'none', keyboardType: 'numbers-and-punctuation' }) : null}
        {f.type === 'textarea' ? input({ multiline: true, style: [styles.input, styles.textarea, err && styles.inputError] }) : null}

        {f.type === 'select' || f.type === 'radio' ? (
          <View style={styles.options} accessibilityRole="radiogroup">
            {opts.map((o) => {
              const ov = optionValue(o); const on = text === ov;
              const Icon = on ? CircleDot : Circle;
              return (
                <Pressable key={ov} onPress={() => set(f.id, ov)} disabled={readOnly} accessibilityRole="radio" accessibilityState={{ checked: on }}
                  style={[styles.option, on && styles.optionOn]}>
                  <Icon size={18} color={on ? colors.accent : colors.textSecondary} />
                  <Text style={styles.optionText}>{optionLabel(o)}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {f.type === 'checkbox' ? (
          <View style={styles.checkRow}>
            <Switch value={v === true} onValueChange={(on) => set(f.id, on)} disabled={readOnly} accessibilityLabel={label} />
            <Text style={styles.checkLabel}>{label}{f.required ? <Text style={styles.req}> *</Text> : null}</Text>
          </View>
        ) : null}

        {f.type === 'checkboxes' ? (
          <View style={styles.options}>
            {opts.map((o) => {
              const ov = optionValue(o);
              const arr = Array.isArray(v) ? (v as string[]) : [];
              const on = arr.includes(ov);
              const Icon = on ? SquareCheck : Square;
              return (
                <Pressable key={ov} disabled={readOnly} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
                  onPress={() => set(f.id, on ? arr.filter((x) => x !== ov) : [...arr, ov])}
                  style={[styles.option, on && styles.optionOn]}>
                  <Icon size={18} color={on ? colors.accent : colors.textSecondary} />
                  <Text style={styles.optionText}>{optionLabel(o)}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {f.type === 'scale' ? (
          <View style={styles.scale}>
            {scaleRange(f).map((n) => {
              const on = v !== undefined && v !== '' && Number(v) === n;
              return (
                <Pressable key={n} onPress={() => set(f.id, n)} disabled={readOnly} accessibilityRole="button" accessibilityLabel={`${label} ${n}`}
                  accessibilityState={{ selected: on }} style={[styles.scaleBtn, on && styles.scaleOn]}>
                  {on ? <Check size={12} color={colors.onAccent} /> : null}
                  <Text style={[styles.scaleText, on && styles.scaleTextOn]}>{n}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {f.type === 'medication_list' ? (
          <MedicationListInput value={v} onChange={(list) => set(f.id, list)} label={label} readOnly={readOnly} invalid={Boolean(err)} search={searchMedications} />
        ) : null}

        {f.type === 'payer' ? (
          <PayerInput value={v} onChange={(name) => set(f.id, name)} label={label} readOnly={readOnly} invalid={Boolean(err)} loadPayers={loadPayers} />
        ) : null}

        {f.type === 'signature' ? (
          <SignaturePad value={typeof v === 'string' ? v : null} onChange={(d) => set(f.id, d ?? '')} onDrawing={onDrawing} invalid={Boolean(err)} />
        ) : null}

        {err ? <Text style={styles.error}>{err}</Text> : null}
      </View>
    );
  };

  const groups = sections(fields);
  return (
    <View style={styles.wrap}>
      {groups.map((g) => (
        <View key={g.name ?? '_'} style={g.name ? styles.section : undefined}>
          {g.name ? <Text style={styles.sectionTitle}>{g.name}</Text> : null}
          <View style={styles.wrap}>{g.fields.map(field)}</View>
        </View>
      ))}
    </View>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  wrap: { gap: space.md },
  section: { gap: space.sm, padding: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: c.border },
  sectionTitle: { ...type.md, color: c.text, fontWeight: '700' },
  heading: { paddingTop: space.sm, borderBottomWidth: 1, borderBottomColor: c.border, paddingBottom: space.xs },
  headingText: { ...type.md, color: c.text, fontWeight: '600' },
  paragraph: { ...type.sm, color: c.textSecondary, backgroundColor: c.raised, padding: space.md, borderRadius: radius.md },
  field: { gap: space.xs },
  label: { ...type.sm, color: c.textStrong },
  req: { color: c.danger },
  help: { ...type.xs, color: c.textMuted },
  input: { minHeight: 46, borderRadius: radius.md, borderWidth: 1, borderColor: c.borderStrong, backgroundColor: c.raised, paddingHorizontal: space.md, color: c.text, ...type.md },
  textarea: { minHeight: 96, paddingTop: space.sm, textAlignVertical: 'top' },
  inputError: { borderColor: c.danger },
  options: { gap: space.xs },
  option: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: c.border },
  optionOn: { borderColor: c.accent },
  optionText: { ...type.sm, color: c.text, flex: 1 },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 },
  checkLabel: { ...type.sm, color: c.text, flex: 1 },
  scale: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  scaleBtn: { minWidth: 44, minHeight: 44, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 2 },
  scaleOn: { backgroundColor: c.accentFrom, borderColor: c.accentFrom },
  scaleText: { ...type.sm, color: c.textSecondary, fontWeight: '600' },
  scaleTextOn: { color: c.onAccent },
  error: { ...type.xs, color: c.danger },
  medWrap: { gap: space.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%', paddingHorizontal: space.sm, minHeight: 32, borderRadius: radius.md, borderWidth: 1, borderColor: c.accent, backgroundColor: c.raised },
  chipText: { ...type.xs, color: c.text, flexShrink: 1 },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  addInput: { flex: 1 },
  addBtn: { minWidth: 44, minHeight: 44, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, alignItems: 'center', justifyContent: 'center' },
  unsupported: { flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: c.raised, alignItems: 'flex-start' },
  unsupportedText: { ...type.xs, color: c.warningText, flex: 1 },
}));
