import { BookOpen, FileDown, FileText, Tag } from 'lucide-react';
import { type DocTemplateType } from '@infrastructure/storage/DocTemplateRepository';

export interface TypeMeta {
  icon: React.ReactNode;
  badgeBg: string;
  badgeText: string;
  borderColor: string;
}

export const TYPE_META: Record<DocTemplateType, TypeMeta> = {
  etiquetas: {
    icon: <Tag className="h-4 w-4" />,
    badgeBg: 'bg-purple-100',
    badgeText: 'text-purple-700',
    borderColor: 'border-purple-200',
  },
  pl: {
    icon: <FileText className="h-4 w-4" />,
    badgeBg: 'bg-blue-100',
    badgeText: 'text-blue-700',
    borderColor: 'border-blue-200',
  },
  ci: {
    icon: <BookOpen className="h-4 w-4" />,
    badgeBg: 'bg-emerald-100',
    badgeText: 'text-emerald-700',
    borderColor: 'border-emerald-200',
  },
  bol: {
    icon: <FileDown className="h-4 w-4" />,
    badgeBg: 'bg-orange-100',
    badgeText: 'text-orange-700',
    borderColor: 'border-orange-200',
  },
};

export const toIso = (ymd: string) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
