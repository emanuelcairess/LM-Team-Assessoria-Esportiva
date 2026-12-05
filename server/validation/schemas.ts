import { z } from 'zod';

export function formatZodError(error: z.ZodError): string {
  return error.issues
    .map((issue) => issue.message)
    .filter(Boolean)
    .join(' ');
}

export const validateSessionSchema = z.object({
  portalArea: z.enum(['athlete', 'prescriber']).optional()
});

export const demoLookupSchema = z.object({
  identifier: z.string().trim().min(1, 'Identificador obrigatório.')
});

export const createPrescriberSchema = z
  .object({
    id: z.string().trim().min(1).optional(),
    name: z.string().trim().min(1, 'Nome, e-mail e especialidade profissional são obrigatórios.').max(120),
    email: z.string().trim().toLowerCase().email('E-mail inválido.'),
    roleType: z.string().trim().min(1, 'Nome, e-mail e especialidade profissional são obrigatórios.').max(80),
    phone: z.string().max(40).optional(),
    birthDate: z.string().max(30).optional(),
    crm_crn_cref: z.string().max(60).optional(),
    avatar: z.string().max(5000).optional(),
    bio: z.string().max(2000).optional(),
    status: z.enum(['Ativo', 'Inativo', 'Pendente']).optional(),
    isAdmin: z.boolean().optional(),
    isMaster: z.boolean().optional(),
    firebaseUid: z.string().max(128).optional(),
    createdAt: z.string().max(64).optional(),
    password: z
      .string()
      .optional()
      .refine(
        (val) => val === undefined || val.trim() === '' || val.trim().length >= 6,
        'A senha deve conter no mínimo 6 caracteres.'
      )
  })
  .passthrough();

export const updatePrescriberSchema = z
  .object({
    id: z.string().trim().optional(),
    prescriberId: z.string().trim().optional(),
    name: z.string().trim().min(1).max(120).optional(),
    email: z.union([z.string().trim().toLowerCase().email('E-mail inválido.'), z.literal('')]).optional(),
    roleType: z.string().trim().min(1).max(80).optional(),
    phone: z.string().max(40).optional(),
    birthDate: z.string().max(30).optional(),
    crm_crn_cref: z.string().max(60).optional(),
    avatar: z.string().max(5000).optional(),
    bio: z.string().max(2000).optional(),
    status: z.enum(['Ativo', 'Inativo', 'Pendente']).optional(),
    isAdmin: z.boolean().optional(),
    isMaster: z.boolean().optional(),
    firebaseUid: z.string().max(128).optional()
  })
  .passthrough()
  .refine((data) => Boolean((data.id && data.id.trim()) || (data.prescriberId && data.prescriberId.trim())), {
    message: 'ID do prescritor é obrigatório para atualização.'
  });

export const promoteAdminSchema = z
  .object({
    prescriberId: z.string().trim().min(1).optional(),
    targetUid: z.string().trim().min(1).optional()
  })
  .refine((data) => Boolean(data.prescriberId || data.targetUid), {
    message: 'ID do prescritor ou UID do usuário é obrigatório.'
  });

export const updateAthleteAssignmentsSchema = z.object({
  athleteId: z.string().trim().min(1, 'athleteId é obrigatório.'),
  coachId: z.string().nullable().optional(),
  coachName: z.string().nullable().optional(),
  nutritionistId: z.string().nullable().optional(),
  nutritionistName: z.string().nullable().optional(),
  doctorId: z.string().nullable().optional(),
  doctorName: z.string().nullable().optional(),
  assignedPrescriberIds: z.array(z.string().trim().min(1)).optional()
});

export const deleteRecordSchema = z.object({
  resource: z.enum(['prescriber', 'athlete', 'user']),
  resourceId: z.string().trim().min(1, 'Tipo de recurso e ID são obrigatórios.')
});

export const toggleStatusSchema = z.object({
  resource: z.enum(['athlete', 'prescriber']),
  resourceId: z.string().trim().min(1, 'Dados incompletos ou status inválido.'),
  nextStatus: z.enum(['Ativo', 'Inativo'])
});

export const setAthletePasswordSchema = z.object({
  athleteId: z.string().trim().min(1, 'ID do aluno é obrigatório.'),
  newPassword: z.string().trim().min(6, 'A senha deve conter no mínimo 6 caracteres.').optional()
});

export const setPrescriberPasswordSchema = z.object({
  prescriberId: z.string().trim().min(1, 'ID do prescritor é obrigatório.'),
  newPassword: z.string().trim().min(6, 'A senha deve conter no mínimo 6 caracteres.')
});

export const changeMyPasswordSchema = z.object({
  newPassword: z.string().trim().min(6, 'A nova senha deve conter no mínimo 6 caracteres.')
});

export const requestPasswordResetSchema = z.object({
  email: z.string().trim().toLowerCase().email('Informe um e-mail válido.')
});

export const generateUserResetLinkSchema = z
  .object({
    email: z.string().trim().toLowerCase().optional(),
    phone: z.string().trim().max(40).optional(),
    userType: z.enum(['athlete', 'prescriber']).optional(),
    targetId: z.string().trim().max(128).optional(),
    targetName: z.string().trim().max(120).optional()
  })
  .refine(
    (data) => {
      const hasValidEmail = Boolean(data.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email));
      const phoneDigits = (data.phone || '').replace(/\D/g, '');
      const hasValidPhone = phoneDigits.length >= 10;
      return hasValidEmail || hasValidPhone;
    },
    {
      message: 'Informe um e-mail válido ou telefone com DDD do usuário.'
    }
  );

export const verifyResetTokenSchema = z.object({
  token: z.string().trim().min(1, 'Token e e-mail são obrigatórios.'),
  email: z.string().trim().toLowerCase().email('Token e e-mail são obrigatórios.')
});

export const resetPasswordWithTokenSchema = z.object({
  token: z.string().trim().min(1, 'Token, e-mail e nova senha (mínimo de 6 caracteres) são obrigatórios.'),
  email: z.string().trim().toLowerCase().email('Token, e-mail e nova senha (mínimo de 6 caracteres) são obrigatórios.'),
  newPassword: z
    .string()
    .trim()
    .min(6, 'Token, e-mail e nova senha (mínimo de 6 caracteres) são obrigatórios.')
});
