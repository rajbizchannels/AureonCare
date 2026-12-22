import React, { useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { AlertTriangle, ArrowLeft, ClipboardList, FileText, NotebookPen, Search, Users } from 'lucide-react-native';
import { QuickNoteSheet } from '@/components/QuickNoteSheet';
import { EntryActionsSheet, type EntryTarget } from '@/components/EntryActionsSheet';
import { canMarkPart2, canSendEuErx, entryKey, protectedSet, type EuErxStatus, type Part2Table } from '@/lib/entryActions';
import { useNavigation } from '@react-navigation/native';
import { useSession } from '@/context/SessionContext';
import { useActivePatient } from '@/context/ActivePatientContext';
import { SplitView } from '@/components/SplitView';
import { Card, Chip, EmptyState, ErrorNote, Loading, SectionLabel } from '@/components/ui';
import { DocumentActions } from '@/components/DocumentActions';
import { formatDate, fullName, humanStatus, useResource } from '@/lib/useResource';
import { useLayout } from '@/lib/device';
import { radius, space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';
import type { Diagnosis, MedicalRecord, PatientRow, Prescription } from '@/lib/api';

/** The roster, and one patient's summary. Two panes on a tablet, one on a phone. */
export const StaffPatientsScreen: React.FC = () => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api } = useSession();
  // Selection is shared so the Chart tab opens on whoever is chosen here,
  // rather than making the clinician pick the same person twice.
  const { patient: selected, setPatient: setSelected } = useActivePatient();
  const [query, setQuery] = useState('');
  const { gutter } = useLayout();

  const patients = useResource<PatientRow[]>(() => api.listPatients(), [api]);

  const rows = useMemo(() => {
    const all = patients.data ?? [];
    const needle = query.trim().toLowerCase();
    if (!needle) return all;
    return all.filter((p) =>
      [p.first_name, p.last_name, p.mrn, p.email].some((f) => f?.toLowerCase().includes(needle))
    );
  }, [patients.data, query]);

  const master = patients.loading ? (
    <Loading />
  ) : (
    <View style={styles.fill}>
      <View style={[styles.searchWrap, { paddingHorizontal: gutter }]}>
        <View style={styles.search}>
          <Search size={18} color={colors.textMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search patients"
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            style={styles.searchInput}
          />
        </View>
      </View>

      {patients.error ? (
        <View style={{ paddingHorizontal: gutter }}>
          <ErrorNote message={patients.error} />
        </View>
      ) : null}

      <FlatList
        data={rows}
        keyExtractor={(p) => p.id}
        contentContainerStyle={[styles.list, { paddingHorizontal: gutter }]}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl refreshing={patients.refreshing} onRefresh={patients.refresh} tintColor={colors.accent} />
        }
        ListEmptyComponent={
          <EmptyState
            icon={<Users size={34} color={colors.textFaint} />}
            title={query ? 'No matches' : 'No patients'}
          />
        }
        renderItem={({ item }) => {
          const name = fullName(item.first_name, item.last_name);
          return (
            <Pressable
              onPress={() => setSelected(item)}
              accessibilityRole="button"
              accessibilityLabel={name}
              style={({ pressed }) => [
                styles.row,
                selected?.id === item.id && styles.rowSelected,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>
                  {[item.first_name?.[0], item.last_name?.[0]].filter(Boolean).join('').toUpperCase() || '?'}
                </Text>
              </View>
              <View style={styles.grow}>
                <Text style={styles.name}>{name}</Text>
                <Text style={styles.meta}>
                  {[item.mrn, formatDate(item.dob ?? item.date_of_birth)].filter(Boolean).join(' · ')}
                </Text>
              </View>
              {item.allergies ? <AlertTriangle size={16} color={colors.danger} /> : null}
            </Pressable>
          );
        }}
      />
    </View>
  );

  return (
    <View style={styles.fill}>
      <SplitView
        hasSelection={Boolean(selected)}
        emptyDetail={{ title: 'Select a patient', hint: 'Their summary appears here.' }}
        master={master}
        detail={selected ? <PatientSummary patient={selected} onBack={() => setSelected(null)} /> : null}
      />
    </View>
  );
};

/** Allergies, active medications, recent diagnoses and documents — read-only. */
const PatientSummary: React.FC<{ patient: PatientRow; onBack: () => void }> = ({ patient, onBack }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, can, role } = useSession();
  const { gutter, isSplit } = useLayout();

  const prescriptions = useResource<Prescription[]>(() => api.listPrescriptions(patient.id), [api, patient.id]);
  const diagnoses = useResource<Diagnosis[]>(() => api.listDiagnoses(patient.id), [api, patient.id]);
  const records = useResource<MedicalRecord[]>(
    () => api.listRecords(patient.id) as Promise<MedicalRecord[]>,
    [api, patient.id]
  );

  const [docError, setDocError] = useState<string | null>(null);
  const name = fullName(patient.first_name, patient.last_name);
  const navigation = useNavigation();
  const canClinical = can('ehr');
  const canWriteNotes = can('ehr', 'create');
  const [noteFor, setNoteFor] = useState<{ id: string; name: string } | null>(null);
  const [target, setTarget] = useState<EntryTarget | null>(null);
  const part2 = useResource(async () => protectedSet(await api.part2Entries(patient.id).catch(() => null)), [api, patient.id]);
  const erx = useResource<EuErxStatus | null>(() => api.euErxStatus().catch(() => null), [api]);
  const mayMark = canMarkPart2(role);
  const marked = (t: Part2Table, id: string | number) => !!part2.data?.has(entryKey(t, id));
  const refreshAll = () => { part2.refresh(); prescriptions.refresh(); };

  return (
    <ScrollView contentContainerStyle={[styles.detail, { paddingHorizontal: gutter }]}>
      {!isSplit && (
        <Pressable onPress={onBack} accessibilityRole="button" style={styles.back}>
          <ArrowLeft size={18} color={colors.accent} />
          <Text style={styles.backLabel}>All patients</Text>
        </Pressable>
      )}

      <View>
        <View style={styles.nameRow}>
          <Text style={[styles.detailName, styles.grow]}>{name}</Text>
          {/* Sick notes for this patient (clinical access only; on a phone Chart is not a tab). */}
          <Pressable onPress={() => navigation.navigate('FormTemplates' as never)} accessibilityRole="button"
                     accessibilityLabel="Fill a form" style={styles.sickNotes}>
            <ClipboardList size={14} color={colors.accent} />
            <Text style={styles.sickNotesText}>Fill a form</Text>
          </Pressable>
          {canWriteNotes ? (
            <Pressable onPress={() => setNoteFor({ id: patient.id, name })} accessibilityRole="button"
                       accessibilityLabel="Quick note" style={styles.sickNotes}>
              <NotebookPen size={14} color={colors.accent} />
              <Text style={styles.sickNotesText}>Note</Text>
            </Pressable>
          ) : null}
          {canClinical ? (
            <Pressable onPress={() => navigation.navigate('ChartSickNotes' as never)} accessibilityRole="button"
                       accessibilityLabel="Sick notes" style={styles.sickNotes}>
              <FileText size={14} color={colors.accent} />
              <Text style={styles.sickNotesText}>Sick notes</Text>
            </Pressable>
          ) : null}
        </View>
        <Text style={styles.meta}>
          {[patient.mrn, formatDate(patient.dob ?? patient.date_of_birth), patient.blood_type]
            .filter(Boolean)
            .join(' · ')}
        </Text>
      </View>

      {/* Allergies lead, and are the one thing styled to be impossible to miss. */}
      <Card style={patient.allergies ? styles.allergyCard : undefined}>
        <View style={styles.allergyRow}>
          {patient.allergies ? <AlertTriangle size={18} color={colors.danger} /> : null}
          <View style={styles.grow}>
            <Text style={[styles.allergyLabel, !patient.allergies && styles.mutedLabel]}>ALLERGIES</Text>
            <Text style={styles.allergyValue}>{patient.allergies || 'None recorded'}</Text>
          </View>
        </View>
      </Card>

      <View style={styles.section}>
        <SectionLabel>Active medications</SectionLabel>
        <Card style={styles.listCard}>
          {prescriptions.loading ? (
            <Text style={styles.muted}>Loading…</Text>
          ) : (prescriptions.data ?? []).length === 0 ? (
            <Text style={styles.muted}>{patient.current_medications || 'None recorded'}</Text>
          ) : (
            (prescriptions.data ?? []).slice(0, 6).map((p) => (
              <Pressable key={String(p.id)} style={styles.listRow}
                disabled={!(mayMark || canSendEuErx(erx.data))}
                accessibilityRole="button" accessibilityHint="Part 2 and e-prescription actions"
                onPress={() => setTarget({ table: 'prescriptions', id: String(p.id),
                  title: p.medication_name ?? p.brand_name ?? p.generic_name ?? 'Medication',
                  subtitle: [p.dosage, p.frequency].filter(Boolean).join(' · '), erxReference: p.erx_reference ?? null })}>
                <View style={styles.grow}>
                  <Text style={styles.listTitle}>
                    {p.medication_name ?? p.brand_name ?? p.generic_name ?? 'Medication'}
                  </Text>
                  <Text style={styles.meta}>{[p.dosage, p.frequency].filter(Boolean).join(' · ')}</Text>
                </View>
                {marked('prescriptions', p.id) ? <Chip label="Part 2" tone="danger" /> : null}
                {p.erx_reference ? <Chip label="Sent" tone="success" /> : null}
                {p.status ? <Chip label={humanStatus(p.status)} tone="neutral" /> : null}
              </Pressable>
            ))
          )}
        </Card>
      </View>

      <View style={styles.section}>
        <SectionLabel>Diagnoses</SectionLabel>
        <Card style={styles.listCard}>
          {(diagnoses.data ?? []).length === 0 ? (
            <Text style={styles.muted}>{diagnoses.loading ? 'Loading…' : 'None recorded'}</Text>
          ) : (
            (diagnoses.data ?? []).slice(0, 6).map((d) => (
              <Pressable key={String(d.id)} style={styles.listRow} disabled={!mayMark}
                accessibilityRole="button" accessibilityHint="Part 2 actions"
                onPress={() => setTarget({ table: 'diagnosis', id: String(d.id), title: d.diagnosis_name,
                  subtitle: [d.diagnosis_code, formatDate(d.diagnosed_date)].filter(Boolean).join(' · ') })}>
                <View style={styles.grow}>
                  <Text style={styles.listTitle}>{d.diagnosis_name}</Text>
                  <Text style={styles.meta}>
                    {[d.diagnosis_code, formatDate(d.diagnosed_date)].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                {marked('diagnosis', d.id) ? <Chip label="Part 2" tone="danger" /> : null}
                {d.status ? <Chip label={humanStatus(d.status)} tone="neutral" /> : null}
              </Pressable>
            ))
          )}
        </Card>
      </View>

      <View style={styles.section}>
        <SectionLabel>Documents</SectionLabel>
        <Card style={styles.listCard}>
          {(records.data ?? []).length === 0 ? (
            <Text style={styles.muted}>{records.loading ? 'Loading…' : 'None on file'}</Text>
          ) : (
            (records.data ?? []).slice(0, 6).map((r) => {
              const file = (r.attachments ?? []).find((a) => a?.messageAttachmentId);
              return (
                <View key={r.id} style={styles.docItem}>
                  <Pressable style={styles.listRow} disabled={!mayMark}
                    accessibilityRole="button" accessibilityHint="Part 2 actions"
                    onPress={() => setTarget({ table: 'medical_records', id: String(r.id), title: r.title ?? r.record_type ?? 'Record',
                      subtitle: formatDate(r.record_date) })}>
                    <View style={styles.grow}>
                      <Text style={styles.listTitle}>{r.title ?? r.record_type}</Text>
                      <Text style={styles.meta}>{formatDate(r.record_date)}</Text>
                    </View>
                    {marked('medical_records', r.id) ? <Chip label="Part 2" tone="danger" /> : null}
                    {r.review_status === 'pending_review' ? <Chip label="Awaiting review" tone="warning" /> : null}
                  </Pressable>
                  {file?.messageAttachmentId ? (
                    <DocumentActions
                      doc={{ kind: 'record', recordId: r.id, attachmentId: file.messageAttachmentId, name: file.originalName }}
                      label={file.originalName ?? 'Document'}
                      onError={setDocError}
                    />
                  ) : null}
                </View>
              );
            })
          )}
        </Card>
        {docError ? <ErrorNote message={docError} /> : null}
      </View>
      <QuickNoteSheet patient={noteFor} onClose={() => setNoteFor(null)} onSaved={() => { records.refresh?.(); }} />
      <EntryActionsSheet
        target={target}
        isProtected={target ? marked(target.table, target.id) : false}
        erx={erx.data ?? null}
        onClose={() => setTarget(null)}
        onChanged={refreshAll}
      />
    </ScrollView>
  );
};

const useStyles = makeStyles((c, t) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg },
  searchWrap: { paddingTop: space.md, paddingBottom: space.sm },
  search: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  searchInput: { flex: 1, color: c.text, ...type.md },
  list: { paddingBottom: space.lg, gap: space.sm, flexGrow: 1 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  rowSelected: { borderColor: c.accentFrom, backgroundColor: c.raised },
  pressed: { opacity: 0.7 },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: c.accentTo,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { ...type.base, color: c.onAccent, fontWeight: '700' },
  grow: { flex: 1, minWidth: 0 },
  name: { ...type.md, color: c.text, fontWeight: '600' },
  meta: { ...type.sm, color: c.textSecondary, marginTop: 2 },
  detail: { paddingVertical: space.lg, gap: space.lg },
  back: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40 },
  backLabel: { ...type.base, color: c.accent },
  detailName: { ...type.xl, color: c.text, fontWeight: '700' },
  allergyCard: { backgroundColor: t.dangerSoft, borderColor: t.dangerBorder },
  allergyRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  allergyLabel: { ...type.xs, color: c.danger, fontWeight: '700', letterSpacing: 0.6 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs, flexWrap: 'wrap' },
  sickNotes: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36, paddingHorizontal: space.sm },
  sickNotesText: { ...type.sm, color: c.accent, fontWeight: '600' },
  mutedLabel: { color: c.textMuted },
  allergyValue: { ...type.base, color: c.text, fontWeight: '600', marginTop: 2 },
  section: { gap: space.sm },
  listCard: { padding: space.md, gap: space.sm },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  docItem: { gap: 2 },
  listTitle: { ...type.base, color: c.text, fontWeight: '500' },
  muted: { ...type.base, color: c.textSecondary },
}));
