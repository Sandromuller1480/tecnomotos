'use client';

import React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Logo } from '@/components/ui/logo';
import {
  Boxes,
  Briefcase,
  ChevronDown,
  ClipboardList,
  ContactRound,
  DollarSign,
  FileText,
  Landmark,
  LayoutDashboard,
  Package,
  PackagePlus,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Store,
  Tag,
  Users,
  UsersRound,
  WalletCards,
  Warehouse,
  Wrench,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';

interface SidebarProps {
  userRole?: string;
  userPermissions?: string[];
  employeeFunction?: string | null;
}

type MenuIcon = React.ComponentType<{ className?: string }>;

interface MenuItem {
  label: string;
  href: string;
  icon: MenuIcon;
  accentWhenInactive?: boolean;
  permission?: string;
  activePath?: string;
  exact?: boolean;
}

interface MenuGroup {
  title?: string;
  icon?: MenuIcon;
  items: MenuItem[];
}

export function Sidebar({ userRole = 'CUSTOMER', userPermissions = [], employeeFunction = null }: SidebarProps) {
  const pathname = usePathname();
  const [isSidebarCollapsed, setIsSidebarCollapsed] = React.useState(true);
  const [manualSelection, setManualSelection] = React.useState<{
    groupKey: string;
    pathname: string;
  } | null>(null);
  const [collapsedGroups, setCollapsedGroups] = React.useState<Record<string, boolean>>({
    Comercial: true,
    'Catálogo': true,
    Clientes: true,
    Oficina: true,
    Financeiro: true,
    Equipe: true,
    Configurações: true,
  });
  const isOwner = userRole === 'OWNER';
  const dashboardHref =
    userRole === 'EMPLOYEE' && employeeFunction === 'SELLER' ? '/admin/dashboard/vendedor' :
    userRole === 'EMPLOYEE' && employeeFunction === 'MECHANIC' ? '/admin/dashboard/mecanico' :
    userRole === 'EMPLOYEE' && employeeFunction === 'CASHIER' ? '/admin/dashboard/caixa' :
    userRole === 'EMPLOYEE' && employeeFunction === 'FINANCIAL' ? '/admin/dashboard/financeiro' :
    '/admin/dashboard';

  const hasPerm = (perm?: string) => {
    if (!perm) return true;
    if (isOwner) return true;
    return userPermissions.includes(perm);
  };

  const isItemActive = (item: MenuItem) => {
    const activePath = item.activePath ?? item.href;
    return item.exact
      ? pathname === activePath
      : pathname === activePath || (activePath !== '/admin/dashboard' && pathname.startsWith(activePath));
  };

  const menuGroups: MenuGroup[] = [
    {
      items: [
        {
          label: 'Painel',
          href: dashboardHref,
          icon: LayoutDashboard,
          accentWhenInactive: true,
          permission: 'dashboard.view',
        },
      ],
    },
    {
      title: 'Comercial',
      icon: Store,
      items: [
        { label: 'Vendas', href: '/admin/vendas', icon: ShoppingCart, permission: 'orders.update' },
        { label: 'Pedidos', href: '/admin/pedidos', icon: ShoppingBag, permission: 'orders.view' },
        { label: 'Orçamentos', href: '/admin/orcamentos?novo=1', activePath: '/admin/orcamentos', icon: ClipboardList, permission: 'orders.view' },
        { label: 'Descontos', href: '/admin/descontos', icon: Tag, permission: 'discounts.view' },
      ],
    },
    {
      title: 'Catálogo',
      icon: Boxes,
      items: [
        { label: 'Produtos', href: '/admin/produtos', icon: Package, permission: 'products.view' },
        { label: 'Compra de produtos', href: '/admin/compras', icon: PackagePlus, permission: 'purchases.view' },
        { label: 'Estoque', href: '/admin/estoque', icon: Warehouse, permission: 'inventory.view' },
      ],
    },
    {
      title: 'Clientes',
      icon: ContactRound,
      items: [
        { label: 'CRM', href: '/admin/crm', icon: Users, permission: 'crm.view' },
        { label: 'Clientes', href: '/admin/clientes', icon: Users, permission: 'customers.view' },
      ],
    },
    {
      title: 'Oficina',
      icon: Wrench,
      items: [
        { label: 'Ordens de Serviço', href: '/admin/oficina', icon: Wrench, permission: 'service_orders.view' },
      ],
    },
    {
      title: 'Financeiro',
      icon: WalletCards,
      items: [
        { label: 'Fluxo de Caixa', href: '/admin/financeiro', icon: DollarSign, permission: 'financial.view' },
      ],
    },
    {
      title: 'Equipe',
      icon: UsersRound,
      items: [
        { label: 'Funcionários', href: '/admin/funcionarios', icon: Briefcase, permission: 'employees.view' },
      ],
    },
    { items: [{ label: 'Relatórios', href: '/admin/relatorios', icon: FileText, permission: 'reports.view' }] },
    {
      title: 'Configurações',
      icon: Settings,
      items: [
        { label: 'Geral', href: '/admin/configuracoes', exact: true, icon: Settings, permission: 'settings.view' },
        { label: 'Fiscal', href: '/admin/configuracoes/fiscal', icon: Landmark, permission: 'fiscal.view' },
      ],
    },
  ];

  const selectedGroupKey = manualSelection?.pathname === pathname
    ? manualSelection.groupKey
    : null;

  const openGroupFromCollapsedSidebar = (groupKey: string) => {
    setIsSidebarCollapsed(false);
    setManualSelection({ groupKey, pathname });
    setCollapsedGroups((current) => ({
      ...current,
      [groupKey]: false,
    }));
  };

  return (
    <aside
      className={cn(
        'h-screen shrink-0 border-r border-brand-grey/15 bg-brand-black text-white transition-[width] duration-300 ease-out',
        'flex flex-col',
        isSidebarCollapsed ? 'w-20' : 'w-72'
      )}
    >
      <div
        className={cn(
          'flex h-16 shrink-0 items-center border-b border-brand-grey/15 transition-all duration-300',
          isSidebarCollapsed ? 'justify-center gap-2 px-2' : 'justify-between px-5'
        )}
      >
        <Link
          href="/admin/dashboard"
          aria-label="Ir para o painel"
          title={isSidebarCollapsed ? 'Painel Tecnomotos' : undefined}
          className="min-w-0"
        >
          {isSidebarCollapsed ? (
            <Image
              src="/icons/icon-192.png"
              alt="Tecnomotos"
              width={32}
              height={32}
              className="object-contain"
              style={{ width: 32, height: 'auto' }}
              priority
            />
          ) : (
            <Logo compact />
          )}
        </Link>

        <button
          type="button"
          onClick={() => setIsSidebarCollapsed((current) => !current)}
          aria-label={isSidebarCollapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
          title={isSidebarCollapsed ? 'Expandir menu' : 'Recolher menu'}
          className="flex h-8 w-8 shrink-0 items-center justify-center border border-brand-grey/25 text-brand-grey transition-colors hover:border-brand-red/70 hover:bg-brand-red/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red"
        >
          {isSidebarCollapsed ? (
            <PanelLeftOpen className="h-4 w-4" />
          ) : (
            <PanelLeftClose className="h-4 w-4" />
          )}
        </button>
      </div>

      <nav
        aria-label="Menu administrativo"
        className={cn(
          'flex-1 overflow-x-hidden overflow-y-auto py-5 transition-[padding] duration-300',
          isSidebarCollapsed ? 'space-y-2 px-3' : 'space-y-5 px-4'
        )}
      >
        {menuGroups.map((group, groupIdx) => {
          const permittedItems = group.items.filter((item) => hasPerm(item.permission));
          if (permittedItems.length === 0) return null;

          const groupKey = group.title ?? `group-${groupIdx}`;
          const isStandaloneGroup = !group.title;
          const isGroupCollapsed = Boolean(group.title && collapsedGroups[groupKey]);
          const hasActiveItem = permittedItems.some(isItemActive);
          const isGroupSelected = selectedGroupKey
            ? selectedGroupKey === groupKey
            : hasActiveItem;
          const GroupIcon = group.icon;

          if (isSidebarCollapsed) {
            if (group.title && GroupIcon) {
              return (
                <button
                  key={groupKey}
                  type="button"
                  onClick={() => openGroupFromCollapsedSidebar(groupKey)}
                  aria-label={`Abrir ${group.title}`}
                  title={group.title}
                  className={cn(
                    'mx-auto flex h-12 w-12 items-center justify-center border-l-2 transition-all',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red',
                    isGroupSelected
                      ? 'border-brand-red bg-brand-red text-white shadow-[0_0_18px_rgba(225,6,0,0.22)]'
                      : 'border-transparent text-brand-red hover:border-brand-red hover:bg-white/5 hover:text-red-400'
                  )}
                >
                  <GroupIcon className="h-5 w-5" />
                </button>
              );
            }

            return permittedItems.map((item) => {
              const Icon = item.icon;
              const active = !selectedGroupKey && isItemActive(item);

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-label={item.label}
                  title={item.label}
                  onClick={() => setManualSelection(null)}
                  className={cn(
                    'mx-auto flex h-12 w-12 items-center justify-center border-l-2 transition-all',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red',
                    active
                      ? 'border-brand-red bg-brand-red text-white shadow-[0_0_18px_rgba(225,6,0,0.22)]'
                      : item.accentWhenInactive
                        ? 'border-transparent text-brand-red hover:border-brand-red hover:bg-white/5 hover:text-red-400'
                        : 'border-transparent text-brand-grey hover:border-brand-red hover:bg-white/5 hover:text-white'
                  )}
                >
                  <Icon className="h-5 w-5" />
                </Link>
              );
            });
          }

          return (
            <div key={groupKey} className="space-y-2">
              {group.title && GroupIcon && (
                <button
                  type="button"
                  aria-expanded={!isGroupCollapsed}
                  onClick={() => {
                    setManualSelection({ groupKey, pathname });
                    setCollapsedGroups((current) => ({
                      ...current,
                      [groupKey]: !current[groupKey],
                    }));
                  }}
                  className={cn(
                    'flex w-full items-center border-l-2 px-3 py-2.5 text-left font-mono text-xs font-black uppercase tracking-[0.16em] transition-all skew-x-[-6deg]',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red',
                    isGroupSelected
                      ? 'border-brand-red bg-brand-red text-white shadow-[0_0_18px_rgba(225,6,0,0.22)]'
                      : 'border-transparent text-brand-red drop-shadow-[0_0_7px_rgba(255,0,0,0.45)] hover:border-brand-red hover:bg-white/[0.03] hover:text-red-400'
                  )}
                >
                  <span className="flex min-w-0 flex-1 skew-x-[6deg] items-center gap-3">
                    <GroupIcon className="h-[18px] w-[18px] shrink-0" />
                    <span className="min-w-0 flex-1 truncate">{group.title}</span>
                    <ChevronDown
                      className={cn(
                        'h-4 w-4 shrink-0 transition-transform duration-200',
                        isGroupCollapsed && '-rotate-90'
                      )}
                    />
                  </span>
                </button>
              )}

              {!isGroupCollapsed && (
                <ul className="space-y-1">
                  {permittedItems.map((item) => {
                    const Icon = item.icon;
                    const active = isStandaloneGroup
                      ? !selectedGroupKey && isItemActive(item)
                      : isItemActive(item);

                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          onClick={() => {
                            if (isStandaloneGroup) {
                              setManualSelection(null);
                              return;
                            }
                            setManualSelection({ groupKey, pathname });
                          }}
                          className={cn(
                            'flex items-center gap-3 border-l-2 px-3 py-2.5 font-mono text-[13px] font-semibold uppercase tracking-wider transition-all skew-x-[-6deg]',
                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red',
                            active
                              ? isStandaloneGroup
                                ? 'border-brand-red bg-brand-red font-bold text-white shadow-[0_0_18px_rgba(225,6,0,0.22)] hover:bg-brand-red'
                                : 'border-brand-grey bg-white/10 font-bold text-white hover:bg-white/10'
                              : isStandaloneGroup && item.accentWhenInactive
                                ? 'border-transparent text-brand-red hover:border-brand-red hover:bg-white/5 hover:text-red-400'
                                : 'border-transparent text-brand-grey hover:bg-white/5 hover:text-white'
                          )}
                        >
                          <span className="flex min-w-0 skew-x-[6deg] items-center gap-3">
                            <Icon className="h-[18px] w-[18px] shrink-0" />
                            <span className="truncate">{item.label}</span>
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </nav>

      <div
        className={cn(
          'shrink-0 border-t border-brand-grey/15 bg-[#050505] p-4 text-center font-mono text-[9px] text-brand-grey',
          isSidebarCollapsed && 'px-2'
        )}
      >
        {isSidebarCollapsed ? 'V1.0' : 'PAINEL ADMINISTRATIVO V1.0'}
      </div>
    </aside>
  );
}
