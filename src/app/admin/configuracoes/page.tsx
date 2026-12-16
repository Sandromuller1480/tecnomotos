'use client';

import React, { useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { Settings } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Breadcrumb } from '@/components/layout/Breadcrumb';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export default function AdminSettingsPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  useEffect(() => {
    async function checkAccess() {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return router.push('/login');

      const { data: hasView } = await supabase.rpc('has_permission', {
        user_uuid: user.id,
        required_permission: 'settings.view'
      });
      if (!hasView) router.push('/403');
    }

    void checkAccess();
  }, [router, supabase]);

  return (
    <div className="space-y-6 text-left">
      <div>
        <Breadcrumb items={[{ label: 'Configurações' }]} />
        <div className="mt-2 flex items-center justify-between border-b border-brand-grey/15 pb-4">
          <div>
            <h1 className="text-2xl font-black italic uppercase tracking-tight text-white">Configurações gerais</h1>
            <p className="mt-1 font-mono text-xs uppercase tracking-widest text-brand-grey">Preferências globais da plataforma</p>
          </div>
          <Badge variant="neutral">Sistema</Badge>
        </div>
      </div>

      <Card className="flex items-start gap-4 p-6">
        <Settings className="mt-0.5 h-6 w-6 text-brand-red" />
        <div>
          <h2 className="text-sm font-bold uppercase tracking-wider text-white">Configurações operacionais</h2>
          <p className="mt-2 max-w-2xl text-xs leading-relaxed text-brand-grey">
            As configurações ativas da empresa são administradas diretamente nos módulos correspondentes do painel.
          </p>
        </div>
      </Card>
    </div>
  );
}
