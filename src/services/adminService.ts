import { auth, db, sendPasswordResetEmail, updatePassword, signOut, signInWithEmailAndPassword } from '../lib/firebase';
import { PrescriberProfile, AthleteProfile, AuditLog, UserProfile, LgpdConsentRecord } from '../types';
import { LGPD_CURRENT_VERSION } from '../config/lgpd';
import { collection, addDoc, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { sanitizeUserEntity } from './userSecurity';

class AdminService {
  /**
   * Helper to get current Firebase Auth user ID Token
   */
  private async getIdToken(): Promise<string | null> {
    try {
      if (!auth.currentUser) return null;
      return await auth.currentUser.getIdToken(true);
    } catch (err) {
      console.warn('Error fetching ID token:', err);
      return null;
    }
  }

  /**
   * Fetch Authoritative User Profile and Permissions from Backend /api/auth/me
   */
  public async getAuthoritativeProfile(): Promise<{
    uid: string;
    email?: string;
    role: UserProfile['role'];
    isAdmin: boolean;
    isMaster: boolean;
    athleteId?: string;
    prescriberId?: string;
    assignedAthleteIds?: string[];
    profile?: UserProfile;
  } | null> {
    const token = await this.getIdToken();
    if (!token) return null;

    try {
      const response = await fetch('/api/auth/me', {
        headers: {
          Authorization: `Bearer ${token}`
        }
      });
      if (!response.ok) {
        throw new Error(`HTTP error ${response.status}`);
      }
      const data = await response.json();
      return data.user;
    } catch (err) {
      console.warn('Backend /api/auth/me unavailable, falling back to direct Firestore fetch:', err);
      if (auth.currentUser && db) {
        const uid = auth.currentUser.uid;
        const [userSnap, adminSnap] = await Promise.all([
          getDoc(doc(db, 'users', uid)),
          getDoc(doc(db, 'admins', uid))
        ]);
        const data = userSnap.data();
        if (!data && !adminSnap.exists()) return null;

        const isAdmin = adminSnap.exists() || (data?.role === 'admin' && data?.isAdmin === true);
        const isMaster = isAdmin && (data?.isMaster === true || adminSnap.data()?.isMaster === true);
        const email = auth.currentUser.email || '';

        return {
          uid,
          email,
          role: isAdmin ? 'admin' : (data?.role || 'athlete'),
          isAdmin,
          isMaster,
          athleteId: data?.athleteId,
          prescriberId: data?.prescriberId,
          assignedAthleteIds: data?.assignedAthleteIds || []
        };
      }
      return null;
    }
  }

  /**
   * Fetch Prescribers from authenticated backend endpoint
   */
  public async getPrescribers(): Promise<PrescriberProfile[]> {
    const token = await this.getIdToken();
    if (!token) return [];

    try {
      const response = await fetch('/api/prescribers', {
        headers: {
          Authorization: `Bearer ${token}`
        }
      });
      if (response.ok) {
        const data = await response.json();
        if (data.success && Array.isArray(data.prescribers)) {
          return data.prescribers as PrescriberProfile[];
        }
      }
    } catch (err) {
      console.warn('Notice loading /api/prescribers:', err);
    }
    return [];
  }

  /**
   * Administrative Operation: Create New Prescriber (Strict Firebase Auth Bearer Token)
   */
  public async createPrescriber(payload: Partial<PrescriberProfile> & { password?: string }): Promise<{
    success: boolean;
    prescriber?: PrescriberProfile;
    inviteResetLink?: string;
    error?: string;
  }> {
    const token = await this.getIdToken();
    if (!token) {
      return { success: false, error: 'Sessão expirada. Autentique-se como Administrador ou Prescritor Master.' };
    }

    try {
      const response = await fetch('/api/admin/create-prescriber', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });
      const result = await response.json();
      if (response.ok && result.success) {
        const cleanPrescriber = sanitizeUserEntity(result.prescriber || payload) as PrescriberProfile;
        return {
          success: true,
          prescriber: cleanPrescriber,
          inviteResetLink: result.inviteResetLink
        };
      }
      return { success: false, error: result.message || result.error || 'Falha ao criar prescritor.' };
    } catch (err: any) {
      console.error('API /api/admin/create-prescriber error:', err?.message || err);
      return { success: false, error: `Falha de rede ao criar prescritor: ${err?.message || err}` };
    }
  }

  /**
   * Administrative Operation: Update Existing Prescriber (Strict Firebase Auth Bearer Token)
   */
  public async updatePrescriber(payload: PrescriberProfile): Promise<{
    success: boolean;
    prescriber?: PrescriberProfile;
    error?: string;
  }> {
    const token = await this.getIdToken();
    if (!token) {
      return { success: false, error: 'Sessão expirada. Autentique-se como Administrador ou Prescritor Master.' };
    }

    const sanitizedPayload = sanitizeUserEntity(payload);

    try {
      const response = await fetch('/api/admin/update-prescriber', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(sanitizedPayload)
      });
      const result = await response.json();
      if (response.ok && result.success) {
        return { success: true, prescriber: sanitizeUserEntity(result.prescriber || sanitizedPayload) as PrescriberProfile };
      }
      return { success: false, error: result.message || result.error || 'Falha ao atualizar prescritor.' };
    } catch (err: any) {
      console.error('API /api/admin/update-prescriber error:', err);
      return { success: false, error: `Falha de rede ao atualizar prescritor: ${err?.message || err}` };
    }
  }

  /**
   * Administrative Operation: Promote User or Prescriber to Admin
   */
  public async promoteAdmin(target: { prescriberId?: string; targetUid?: string }): Promise<{
    success: boolean;
    error?: string;
  }> {
    const token = await this.getIdToken();
    if (!token) {
      return { success: false, error: 'Sessão expirada. Autentique-se como Administrador Geral.' };
    }

    try {
      const response = await fetch('/api/admin/promote-admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(target)
      });
      const result = await response.json();
      if (response.ok && result.success) {
        return { success: true };
      }
      return { success: false, error: result.message || 'Falha ao promover administrador.' };
    } catch (err: any) {
      console.error('API error promoting admin:', err);
      return { success: false, error: `Falha de rede ao promover administrador: ${err?.message || err}` };
    }
  }

  /**
   * Administrative Operation: Update Athlete Assignments
   */
  public async updateAthleteAssignments(payload: {
    athleteId: string;
    coachId?: string;
    coachName?: string;
    nutritionistId?: string;
    nutritionistName?: string;
    doctorId?: string;
    doctorName?: string;
    assignedPrescriberIds?: string[];
  }): Promise<{ success: boolean; error?: string }> {
    const token = await this.getIdToken();
    if (!token) {
      return { success: false, error: 'Sessão expirada. Autentique-se como Administrador Geral.' };
    }

    try {
      const response = await fetch('/api/admin/update-athlete-assignments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });
      const result = await response.json();
      if (response.ok && result.success) {
        return { success: true };
      }
      return { success: false, error: result.message || result.error || 'Falha ao atualizar vínculos.' };
    } catch (err: any) {
      console.error('API error updating athlete assignments:', err);
      return { success: false, error: `Falha de rede ao atualizar vínculos: ${err?.message || err}` };
    }
  }

  /**
   * Administrative Operation: Delete Record
   */
  public async deleteRecord(resource: 'prescriber' | 'athlete' | 'user', resourceId: string): Promise<{
    success: boolean;
    error?: string;
  }> {
    const token = await this.getIdToken();
    if (!token) {
      return { success: false, error: 'Sessão expirada. Autentique-se como Administrador Geral.' };
    }

    try {
      const response = await fetch('/api/admin/delete-record', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ resource, resourceId })
      });
      const result = await response.json();
      if (response.ok && result.success) {
        return { success: true };
      }
      return { success: false, error: result.message || 'Falha ao excluir registro.' };
    } catch (err: any) {
      console.error('API error deleting record:', err);
      return { success: false, error: `Falha de rede ao excluir registro: ${err?.message || err}` };
    }
  }

  /**
   * Administrative Operation: Toggle Status
   */
  public async toggleStatus(resource: 'athlete' | 'prescriber', resourceId: string, nextStatus: 'Ativo' | 'Inativo'): Promise<{
    success: boolean;
    status?: string;
    error?: string;
  }> {
    const token = await this.getIdToken();
    if (!token) {
      return { success: false, error: 'Sessão expirada. Autentique-se como Administrador ou Master.' };
    }

    try {
      const response = await fetch('/api/admin/toggle-status', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ resource, resourceId, nextStatus })
      });
      const result = await response.json();
      if (response.ok && result.success) {
        return { success: true, status: result.status };
      }
      return { success: false, error: result.message || 'Falha ao alterar status.' };
    } catch (err: any) {
      console.error('API error toggling status:', err);
      return { success: false, error: `Falha de rede ao alterar status: ${err?.message || err}` };
    }
  }

  /**
   * Fetch Audit Logs from Backend
   */
  public async getAuditLogs(): Promise<AuditLog[]> {
    const token = await this.getIdToken();
    if (!token) return [];

    try {
      const response = await fetch('/api/admin/audit-logs', {
        headers: {
          Authorization: `Bearer ${token}`
        }
      });
      if (response.ok) {
        const data = await response.json();
        return data.logs || [];
      }
    } catch (err) {
      console.warn('Error fetching audit logs:', err);
    }
    return [];
  }

  /**
   * Request Official Password Reset via Email (NEVER leaks reset links publicly)
   */
  public async requestPasswordReset(email: string): Promise<{
    success: boolean;
    message: string;
    error?: string;
  }> {
    const cleanEmail = email.toLowerCase().trim();
    let serverMessage = '';

    try {
      const response = await fetch('/api/auth/request-password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail })
      });
      const result = await response.json();
      if (response.ok && result.success) {
        serverMessage = result.message;
      }
    } catch (err) {
      console.warn('Backend password reset request notice:', err);
    }

    try {
      if (auth) {
        await sendPasswordResetEmail(auth, cleanEmail);
      }
    } catch (err: any) {
      console.warn('Client sendPasswordResetEmail notice:', err?.code || err?.message);
    }

    return {
      success: true,
      message:
        serverMessage ||
        'Se o e-mail estiver cadastrado no sistema, as instruções oficiais de redefinição foram enviadas. Verifique sua caixa de entrada e a pasta de Spam.'
    };
  }

  /**
   * Administrative Operation: Generate Official Password Reset / First-Access Invite Link
   */
  public async generateUserResetLink(
    target:
      | string
      | {
          email?: string;
          phone?: string;
          userType?: 'athlete' | 'prescriber';
          targetId?: string;
          targetName?: string;
        }
  ): Promise<{
    success: boolean;
    resetLink?: string;
    authEmail?: string;
    message?: string;
    error?: string;
  }> {
    const token = await this.getIdToken();
    if (!token) {
      return { success: false, error: 'Sessão expirada. Autentique-se como Administrador ou Treinador.' };
    }

    const bodyPayload =
      typeof target === 'string'
        ? { email: target.toLowerCase().trim() }
        : {
            ...(target.email ? { email: target.email.toLowerCase().trim() } : {}),
            ...(target.phone ? { phone: target.phone.trim() } : {}),
            ...(target.userType ? { userType: target.userType } : {}),
            ...(target.targetId ? { targetId: target.targetId.trim() } : {}),
            ...(target.targetName ? { targetName: target.targetName.trim() } : {})
          };

    try {
      const response = await fetch('/api/admin/generate-user-reset-link', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(bodyPayload)
      });
      const result = await response.json();
      if (response.ok && result.success) {
        return {
          success: true,
          resetLink: result.resetLink,
          authEmail: result.authEmail,
          message: result.message
        };
      }
      return { success: false, error: result.message || result.error || 'Falha ao gerar link de acesso.' };
    } catch (err: any) {
      console.error('Error in generateUserResetLink:', err);
      return { success: false, error: 'Erro de comunicação ao gerar link de acesso.' };
    }
  }

  /**
   * Verify Direct Password Reset Token
   */
  public async verifyResetToken(token: string, email: string): Promise<{
    valid: boolean;
    error?: string;
  }> {
    try {
      const response = await fetch('/api/auth/verify-reset-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, email: email.toLowerCase().trim() })
      });
      const data = await response.json();
      return { valid: Boolean(data.valid), error: data.error };
    } catch (err: any) {
      return { valid: false, error: err.message || 'Erro ao validar link de redefinição.' };
    }
  }

  /**
   * Complete Password Reset using Direct Token
   */
  public async resetPasswordWithToken(token: string, email: string, newPassword: string): Promise<{
    success: boolean;
    message?: string;
    error?: string;
  }> {
    try {
      const response = await fetch('/api/auth/reset-password-with-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          email: email.toLowerCase().trim(),
          newPassword
        })
      });
      const data = await response.json();
      if (response.ok && data.success) {
        return { success: true, message: data.message };
      }
      return { success: false, error: data.message || data.error || 'Falha ao redefinir senha.' };
    } catch (err: any) {
      console.error('Error calling /api/auth/reset-password-with-token:', err);
      return { success: false, error: 'Erro de comunicação ao redefinir senha.' };
    }
  }

  /**
   * Unified Prescriber Login via Firebase Authentication
   */
  public async prescriberLogin(email: string, password: string): Promise<{
    success: boolean;
    profile?: PrescriberProfile;
    uid?: string;
    error?: string;
  }> {
    try {
      const cleanEmail = email.toLowerCase().trim();
      const userCredential = await signInWithEmailAndPassword(auth, cleanEmail, password);
      const fbUser = userCredential.user;
      const token = await fbUser.getIdToken(true);

      const response = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json();

      if (!response.ok || !data.success) {
        await signOut(auth);
        return {
          success: false,
          error: data.message || 'Acesso negado: Perfil não autorizado ou conta inativa.'
        };
      }

      const prescriberProfile = data.user?.profile || data.user;
      if (!prescriberProfile || (!data.user?.isAdmin && data.user?.role === 'athlete')) {
        await signOut(auth);
        return {
          success: false,
          error: 'Perfil profissional não encontrado para esta conta.'
        };
      }

      return {
        success: true,
        profile: sanitizeUserEntity(prescriberProfile) as PrescriberProfile,
        uid: fbUser.uid
      };
    } catch (err: any) {
      console.warn('Unified prescriber login error in Firebase Auth:', err);
      const code = err?.code || '';
      let errorMsg = 'E-mail ou senha incorretos.';
      if (code === 'auth/user-not-found' || code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        errorMsg = 'E-mail ou senha incorretos. Verifique suas credenciais ou solicite a redefinição de senha.';
      } else if (code === 'auth/too-many-requests') {
        errorMsg = 'Muitas tentativas sem sucesso. Tente novamente mais tarde.';
      } else if (err?.message) {
        errorMsg = err.message;
      }
      return { success: false, error: errorMsg };
    }
  }

  /**
   * Unified Athlete Login via Firebase Authentication (Phone + Password, no public lookup endpoint)
   */
  public async athleteLogin(phoneOrEmail: string, password: string): Promise<{
    success: boolean;
    athlete?: AthleteProfile;
    uid?: string;
    error?: string;
  }> {
    try {
      const cleanDigits = phoneOrEmail.replace(/\D/g, '');
      const loginEmail = phoneOrEmail.includes('@')
        ? phoneOrEmail.toLowerCase().trim()
        : `${cleanDigits}@athlete.lmteam.com`;

      const userCredential = await signInWithEmailAndPassword(auth, loginEmail, password);
      const fbUser = userCredential.user;
      const token = await fbUser.getIdToken(true);

      const response = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json();

      if (!response.ok || !data.success) {
        await signOut(auth);
        return {
          success: false,
          error: data.message || 'Conta inativa ou não autorizada.'
        };
      }

      const athleteProfile = data.user?.profile || data.user;
      if (!athleteProfile) {
        await signOut(auth);
        return {
          success: false,
          error: 'Perfil de aluno não encontrado para esta conta.'
        };
      }

      return {
        success: true,
        athlete: sanitizeUserEntity(athleteProfile) as AthleteProfile,
        uid: fbUser.uid
      };
    } catch (err: any) {
      console.warn('Unified athlete login error in Firebase Auth:', err);
      const code = err?.code || '';
      let errorMsg = 'Telefone ou senha incorretos.';
      if (code === 'auth/user-not-found' || code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        errorMsg = 'Telefone ou senha incorretos. Solicite o link de acesso ou redefinição ao seu treinador.';
      } else if (code === 'auth/too-many-requests') {
        errorMsg = 'Muitas tentativas incorretas. Tente novamente em alguns minutos.';
      } else if (err?.message) {
        errorMsg = err.message;
      }
      return { success: false, error: errorMsg };
    }
  }

  /**
   * Administrative / Linked Professional: Set or Update Athlete Access Password
   */
  public async setAthletePassword(athleteId: string, newPassword: string): Promise<{
    success: boolean;
    password?: string;
    error?: string;
  }> {
    const token = await this.getIdToken();
    if (!token) {
      return { success: false, error: 'Sessão expirada. Autentique-se como Administrador ou Profissional vinculado.' };
    }

    try {
      const response = await fetch('/api/admin/set-athlete-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ athleteId, newPassword })
      });
      const result = await response.json();
      if (response.ok && result.success) {
        return { success: true };
      }
      return { success: false, error: result.message || result.error || 'Falha ao atualizar senha do aluno no Firebase Auth.' };
    } catch (err: any) {
      console.error('API error setting athlete password:', err);
      return { success: false, error: `Falha de rede ao atualizar senha do aluno: ${err?.message || err}` };
    }
  }

  /**
   * Administrative/Admin: Set or Update Prescriber Access Password (Strict Bearer Token)
   */
  public async setPrescriberPassword(
    prescriberId: string,
    newPassword: string,
    _meta?: { email?: string; name?: string; roleType?: string }
  ): Promise<{
    success: boolean;
    message?: string;
    error?: string;
  }> {
    const token = await this.getIdToken();
    if (!token) {
      return { success: false, error: 'Sessão expirada. Autentique-se como Administrador Geral ou Prescritor Master.' };
    }

    try {
      const response = await fetch('/api/admin/set-prescriber-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          prescriberId,
          newPassword
        })
      });
      const result = await response.json();
      if (response.ok && result.success) {
        return {
          success: true,
          message: result.message || 'Senha do prescritor atualizada com sucesso no Firebase Auth.'
        };
      }
      return { success: false, error: result.message || result.error || 'Falha ao atualizar senha do prescritor no Firebase Auth.' };
    } catch (err: any) {
      console.error('API error setting prescriber password:', err);
      return { success: false, error: `Falha de rede ao atualizar senha do prescritor: ${err?.message || err}` };
    }
  }

  /**
   * Self-Service: Logged-in User Change Own Password
   */
  public async changeMyPassword(options: {
    newPassword: string;
    userId?: string;
    userType?: 'athlete' | 'prescriber' | 'admin';
    email?: string;
    phone?: string;
  }): Promise<{
    success: boolean;
    message: string;
    error?: string;
  }> {
    const { newPassword } = options;

    if (!newPassword || newPassword.trim().length < 6) {
      return { success: false, message: 'A nova senha deve ter no mínimo 6 caracteres.' };
    }

    const cleanPassword = newPassword.trim();
    const token = await this.getIdToken();
    if (!token) {
      return { success: false, message: 'Sessão expirada. Faça login novamente para alterar sua senha.', error: 'UNAUTHENTICATED' };
    }

    let clientUpdated = false;
    if (auth.currentUser) {
      try {
        await updatePassword(auth.currentUser, cleanPassword);
        clientUpdated = true;
      } catch (fbAuthErr: any) {
        console.warn('Firebase Auth client updatePassword notice:', fbAuthErr?.code || fbAuthErr?.message);
      }
    }

    try {
      const response = await fetch('/api/auth/change-my-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ newPassword: cleanPassword })
      });
      const result = await response.json();
      if (response.ok && result.success) {
        return { success: true, message: result.message || 'Senha alterada no Firebase Auth com sucesso!' };
      }
      if (!clientUpdated) {
        return { success: false, message: result.message || result.error || 'Falha ao alterar senha no Firebase Auth.', error: result.message || result.error };
      }
    } catch (err: any) {
      console.error('Backend change-my-password error:', err);
      if (!clientUpdated) {
        return { success: false, message: `Falha de conexão ao atualizar senha: ${err?.message || err}`, error: err?.message || err };
      }
    }

    if (clientUpdated) {
      return { success: true, message: 'Senha atualizada no Firebase Auth com sucesso!' };
    }

    return { success: false, message: 'Não foi possível atualizar a senha. Tente novamente.', error: 'UPDATE_PASSWORD_FAILED' };
  }

  /**
   * Administrative/Migration: Migrate users to Firebase Auth and purge legacy passwords
   */
  public async migrateUsersToAuth(): Promise<{
    success: boolean;
    migratedAthletes?: number;
    migratedPrescribers?: number;
    purgedFieldsCount?: number;
    resetLinks?: Array<{ email: string; resetLink: string; role: string }>;
    message?: string;
    error?: string;
  }> {
    const token = await this.getIdToken();
    if (!token) {
      return { success: false, error: 'Sessão expirada. Autentique-se como Administrador Geral.' };
    }

    try {
      const response = await fetch('/api/admin/migrate-users-to-auth', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        }
      });
      const data = await response.json();
      if (response.ok && data.success) {
        return data;
      }
      return { success: false, error: data.message || 'Falha na migração de usuários.' };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  /**
   * Client Audit Logging
   */
  public async logClientAudit(log: {
    action: AuditLog['action'];
    resource: AuditLog['resource'];
    resourceId: string;
    details?: string;
    changes?: Record<string, any>;
  }): Promise<void> {
    if (!auth.currentUser || !db) return;
    try {
      const logDoc = {
        id: `audit_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        actorUid: auth.currentUser.uid,
        actorEmail: auth.currentUser.email || 'authenticated-user',
        action: log.action,
        resource: log.resource,
        resourceId: log.resourceId,
        timestamp: new Date().toISOString(),
        details: log.details || '',
        changes: log.changes || {}
      };
      await addDoc(collection(db, 'audit_logs'), logDoc);
    } catch (e) {
      console.warn('Could not write client audit log:', e);
    }
  }

  /**
   * User Self-Registration (/users/{uid})
   */
  public async selfRegister(data: Partial<UserProfile>): Promise<{ success: boolean; user?: any; error?: string }> {
    const token = await this.getIdToken();
    if (token) {
      try {
        const response = await fetch('/api/users/self-register', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify(data)
        });
        const resData = await response.json();
        if (response.ok) {
          return { success: true, user: resData.user };
        }
        return { success: false, error: resData.message || resData.error };
      } catch (err: any) {
        return { success: false, error: err.message };
      }
    }

    if (auth.currentUser && db) {
      try {
        const uid = auth.currentUser.uid;
        const sanitizedData = {
          id: uid,
          email: auth.currentUser.email || '',
          name: data.name || 'Novo Aluno',
          role: 'athlete' as const,
          status: 'Ativo' as const,
          phone: data.phone,
          avatar: data.avatar,
          birthDate: data.birthDate,
          cpf: data.cpf,
          bio: data.bio,
          gender: data.gender,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        await setDoc(doc(db, 'users', uid), sanitizedData);
        return { success: true, user: sanitizedData };
      } catch (e: any) {
        return { success: false, error: e.message };
      }
    }

    return { success: false, error: 'Usuário não autenticado.' };
  }

  /**
   * User Self Profile Update (/users/{uid})
   */
  public async updateProfile(updates: Partial<UserProfile>): Promise<{ success: boolean; profile?: any; error?: string }> {
    const token = await this.getIdToken();
    if (token) {
      try {
        const response = await fetch('/api/users/profile', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify(updates)
        });
        const resData = await response.json();
        if (response.ok) {
          return { success: true, profile: resData.profile };
        }
        return { success: false, error: resData.message || resData.error };
      } catch (err: any) {
        return { success: false, error: err.message };
      }
    }

    if (auth.currentUser && db) {
      try {
        const uid = auth.currentUser.uid;
        const {
          athleteId,
          prescriberId,
          assignedAthleteIds,
          isAdmin,
          isMaster,
          role,
          status,
          id,
          email,
          requiresPasswordChange,
          ...allowedUpdates
        } = updates as any;
        allowedUpdates.updatedAt = new Date().toISOString();
        await updateDoc(doc(db, 'users', uid), sanitizeUserEntity(allowedUpdates));
        return { success: true, profile: allowedUpdates };
      } catch (e: any) {
        return { success: false, error: e.message };
      }
    }

    return { success: false, error: 'Usuário não autenticado.' };
  }

  private getLocalConsentStorageKey(): string {
    return `lm_team_lgpd_consent_v1_${auth.currentUser?.uid || 'local'}`;
  }

  public async getLgpdConsentStatus(): Promise<{
    accepted: boolean;
    currentVersion: string;
    consent: LgpdConsentRecord | null;
  }> {
    const token = await this.getIdToken();
    if (token) {
      try {
        const response = await fetch('/api/lgpd/consent-status', {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (response.ok) {
          const data = await response.json();
          if (data.accepted && data.consent) {
            try {
              localStorage.setItem(this.getLocalConsentStorageKey(), JSON.stringify(data.consent));
            } catch {}
          }
          return {
            accepted: Boolean(data.accepted),
            currentVersion: data.currentVersion || LGPD_CURRENT_VERSION,
            consent: data.consent || null
          };
        }
      } catch (err) {
        console.warn('[LGPD] Falling back to local consent cache:', err);
      }
    }

    try {
      const cached = localStorage.getItem(this.getLocalConsentStorageKey());
      if (cached) {
        const parsed = JSON.parse(cached) as LgpdConsentRecord;
        if (parsed?.version === LGPD_CURRENT_VERSION && parsed?.healthDataConsent === true) {
          return { accepted: true, currentVersion: LGPD_CURRENT_VERSION, consent: parsed };
        }
      }
    } catch {}

    return { accepted: false, currentVersion: LGPD_CURRENT_VERSION, consent: null };
  }

  public async acceptLgpdConsent(version: string = LGPD_CURRENT_VERSION): Promise<{
    success: boolean;
    consent?: LgpdConsentRecord;
    error?: string;
  }> {
    const token = await this.getIdToken();
    if (token) {
      try {
        const response = await fetch('/api/lgpd/consent', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            version,
            acceptedTerms: true,
            acceptedPrivacy: true,
            acceptedHealthData: true
          })
        });
        const data = await response.json();
        if (response.ok && data.success) {
          try {
            localStorage.setItem(this.getLocalConsentStorageKey(), JSON.stringify(data.consent));
          } catch {}
          return { success: true, consent: data.consent };
        }
        return { success: false, error: data.message || 'Falha ao registrar aceite LGPD.' };
      } catch (err: any) {
        return { success: false, error: err?.message || 'Erro de rede ao registrar aceite LGPD.' };
      }
    }

    const fallbackConsent: LgpdConsentRecord = {
      version,
      termsVersion: '1.0',
      privacyVersion: '1.0',
      healthDataConsent: true,
      acceptedAt: new Date().toISOString()
    };
    try {
      localStorage.setItem(this.getLocalConsentStorageKey(), JSON.stringify(fallbackConsent));
    } catch {}
    return { success: true, consent: fallbackConsent };
  }

  public async exportLgpdData(subjectUid?: string): Promise<{
    success: boolean;
    data?: Record<string, any>;
    error?: string;
  }> {
    const token = await this.getIdToken();
    if (!token) {
      return { success: false, error: 'Sessão não autenticada no servidor. Faça login novamente.' };
    }

    const url = subjectUid
      ? `/api/lgpd/export/${encodeURIComponent(subjectUid)}`
      : '/api/lgpd/my-data';

    try {
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json();
      if (!response.ok) {
        return { success: false, error: data?.message || 'Falha ao exportar dados LGPD.' };
      }

      if (typeof document !== 'undefined') {
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const blobUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = blobUrl;
        link.download = `lm-team-lgpd-export-${data.subjectUid || subjectUid || 'me'}.json`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(blobUrl);
      }

      return { success: true, data };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Erro de rede ao exportar dados.' };
    }
  }

  public async anonymizeUserLgpd(targetUid: string, reason: string): Promise<{
    success: boolean;
    result?: Record<string, any>;
    error?: string;
  }> {
    const token = await this.getIdToken();
    if (!token) {
      return { success: false, error: 'Sessão expirada. Autentique-se como Administrador Geral.' };
    }

    try {
      const response = await fetch('/api/admin/lgpd/anonymize-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ targetUid, reason, deleteAuthAccount: true })
      });
      const result = await response.json();
      if (response.ok && result.success) {
        return { success: true, result };
      }
      return { success: false, error: result?.message || 'Falha ao executar anonimização LGPD.' };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Erro de rede ao executar anonimização LGPD.' };
    }
  }
}

export const adminService = new AdminService();
