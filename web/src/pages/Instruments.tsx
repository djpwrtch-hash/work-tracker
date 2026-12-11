import DashboardLayout from '@/components/DashboardLayout';
import { useAuth } from '@/context/AuthContext';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, getApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import { useMemo, useState } from 'react';
import { Plus, Loader2, Trash2, Wrench, Pencil } from 'lucide-react';
import { useConfirm } from '@/components/ConfirmDialog';
import { toast } from 'sonner';
import ResponsiveTable, { type Column } from '@/components/ResponsiveTable';
import Modal from '@/components/Modal';
import InstrumentsWipBanner from '@/components/InstrumentsWipBanner';

// Flip to false once the Instruments feature is finished.
const INSTRUMENTS_WIP = true;

export default function InstrumentsPage() {
  const { user, loading } = useAuth();
  const isManager = user?.accessLevel === 'director' || user?.accessLevel === 'hr';
  const qc = useQueryClient();
  const { confirm } = useConfirm();

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState({ title: '', text: '' });
  const [error, setError] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['instruments'],
    queryFn: async () => (await api.get('/instruments', { params: { limit: 100 } })).data,
    enabled: !loading && !!user,
  });
  const instruments = data?.instruments ?? [];

  const openCreate = () => { setEditing(null); setForm({ title: '', text: '' }); setError(''); setShowForm(true); };
  const openEdit = (i: any) => { setEditing(i); setForm({ title: i.title, text: i.text ?? '' }); setError(''); setShowForm(true); };

  const save = useMutation({
    mutationFn: async () => {
      const payload = { title: form.title.trim(), text: form.text.trim() === '' ? null : form.text.trim() };
      return editing
        ? (await api.patch(`/instruments/${editing.id}`, payload)).data
        : (await api.post('/instruments', payload)).data;
    },
    onSuccess: () => {
      toast.success(editing ? 'Instrument updated' : 'Instrument added');
      setShowForm(false);
      qc.invalidateQueries({ queryKey: ['instruments'] });
    },
    onError: (e: any) => setError(getApiError(e, 'Failed to save instrument')),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => (await api.delete(`/instruments/${id}`)).data,
    onSuccess: () => { toast.success('Instrument deleted'); qc.invalidateQueries({ queryKey: ['instruments'] }); },
    onError: () => toast.error('Failed to delete instrument'),
  });

  const columns = useMemo<Column<any>[]>(() => [
    { header: 'Title', key: 'title', render: (i: any) => <span className="text-white font-medium">{i.title}</span> },
    { header: 'Details', key: 'text', render: (i: any) => <span className="text-slate-300 whitespace-pre-wrap">{i.text || '-'}</span> },
    { header: 'Added By', key: 'createdBy', render: (i: any) => <span className="text-slate-300 text-xs">{i.createdBy ? `${i.createdBy.firstName ?? ''} ${i.createdBy.lastName ?? ''}`.trim() : '-'}</span> },
    { header: 'Updated', key: 'updatedAt', render: (i: any) => <span className="text-slate-400 text-xs">{i.updatedAt ? formatDateTime(i.updatedAt) : '-'}</span> },
  ], []);

  return (
    <DashboardLayout>
      <div className="space-y-6 animate-fade-in">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-bold text-white">Instruments</h1>
            <p className="text-sm text-slate-400 mt-1">Equipment and assets available to the team</p>
          </div>
          {isManager && (
            <button onClick={openCreate}
              disabled={INSTRUMENTS_WIP}
              title={INSTRUMENTS_WIP ? 'Instruments is under progress' : undefined}
              className="flex items-center gap-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white px-4 py-2.5 text-sm font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed">
              <Plus className="h-4 w-4" />Add Instrument
            </button>
          )}
        </div>

        {INSTRUMENTS_WIP && <InstrumentsWipBanner />}

        <ResponsiveTable
          columns={columns}
          data={instruments}
          rowKey={(i: any) => i.id}
          empty={isLoading
            ? <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
            : <p className="text-sm text-slate-500">No instruments added</p>}
          actions={isManager && !INSTRUMENTS_WIP ? (i: any) => (
            <div className="flex items-center gap-1">
              <button onClick={() => openEdit(i)} aria-label="Edit instrument" title="Edit instrument"
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition">
                <Pencil className="h-4 w-4" />
              </button>
              <button
                onClick={async () => {
                  if (await confirm({ title: 'Delete Instrument', message: `"${i.title}" will be permanently removed. Continue?`, variant: 'danger', confirmText: 'Delete' })) remove.mutate(i.id);
                }}
                aria-label="Delete instrument" title="Delete instrument"
                className="p-1.5 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ) : undefined}
        />

        <Modal open={showForm} onClose={() => setShowForm(false)} title={editing ? 'Edit Instrument' : 'Add Instrument'}>
          <div className="space-y-4">
            {error && <div className="bg-rose-500/10 border border-rose-500/20 text-rose-400 text-sm rounded-xl px-4 py-3">{error}</div>}
            <div>
              <label className="block text-sm text-slate-300 mb-1">Title *</label>
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" placeholder="e.g. Laptop" />
            </div>
            <div>
              <label className="block text-sm text-slate-300 mb-1">Details</label>
              <textarea value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} rows={4}
                className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-white" placeholder="e.g. Dell Latitude 5440, asset #123" />
            </div>
            <button onClick={() => save.mutate()} disabled={!form.title.trim() || save.isPending}
              className="w-full rounded-xl bg-violet-600 hover:bg-violet-700 text-white py-2.5 text-sm font-semibold transition disabled:opacity-50 flex items-center justify-center gap-2">
              {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wrench className="h-4 w-4" />}
              {editing ? 'Save Changes' : 'Add Instrument'}
            </button>
          </div>
        </Modal>
      </div>
    </DashboardLayout>
  );
}
