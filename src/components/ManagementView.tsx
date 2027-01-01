import React, { useState, useEffect } from 'react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  signOut,
} from 'firebase/auth';
import { getVerifierAuth } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useSync } from '../context/SyncContext';
import { User, Department, Branch, AuditLog, NIGERIAN_STATES } from '../types';
import {
  Building2,
  Users,
  MapPin,
  History,
  Edit2,
  Check,
  X,
  Lock,
  Phone,
  Key,
  Trash2,
  AlertTriangle,
} from 'lucide-react';
import { ModalPortal } from './ModalPortal';
import { PasswordInput } from './PasswordInput';
import {
  isHeadquartersBranch,
  isPlaceholderAddress,
  isValidPhoneNumberInput,
} from '../utils/collectionAddressUtils';

const FIELD_INPUT =
  'w-full px-3.5 py-2.5 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15 transition-all';

interface ManagementViewProps {
  onOpenWhatsAppInbox?: () => void;
  initialTab?: 'company' | 'branches' | 'employees' | 'security' | 'audit';
}

export const ManagementView: React.FC<ManagementViewProps> = ({
  onOpenWhatsAppInbox,
  initialTab,
}) => {
  const { user, company, subscription, updateCompany, updateUser } = useAuth();
  const { branches, refreshData } = useSync();

  const [activeTab, setActiveTab] = useState<'company' | 'branches' | 'employees' | 'security' | 'audit'>(
    initialTab || 'company'
  );

  // Company Form
  const [compName, setCompName] = useState(company?.name || '');
  const [compProfile, setCompProfile] = useState(company?.profile || '');
  const [compAddress, setCompAddress] = useState(company?.address || '');
  const [compPhone, setCompPhone] = useState(company?.contactPhone || '');
  const [compState, setCompState] = useState(company?.state || 'Lagos');
  const [compCac, setCompCac] = useState(company?.cacNumber || '');
  const [compSavedMsg, setCompSavedMsg] = useState(false);
  const [compSaveError, setCompSaveError] = useState<string | null>(null);

  // Departments
  const [departments, setDepartments] = useState<Department[]>([]);

  // Branches
  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchCode, setNewBranchCode] = useState('');
  const [newBranchAddress, setNewBranchAddress] = useState('');
  const [newBranchState, setNewBranchState] = useState<string>(company?.state || 'Lagos');
  const [newBranchPhone, setNewBranchPhone] = useState('');
  const [branchFormMsg, setBranchFormMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [editBranchName, setEditBranchName] = useState('');
  const [editBranchCode, setEditBranchCode] = useState('');
  const [editBranchAddress, setEditBranchAddress] = useState('');
  const [editBranchState, setEditBranchState] = useState('Lagos');
  const [editBranchPhone, setEditBranchPhone] = useState('');
  const [editBranchStatus, setEditBranchStatus] = useState<'active' | 'inactive'>('active');
  const [branchActionLoading, setBranchActionLoading] = useState(false);
  const [branchActionError, setBranchActionError] = useState<string | null>(null);
  const [branchToDelete, setBranchToDelete] = useState<Branch | null>(null);

  // Employees
  const [employees, setEmployees] = useState<User[]>([]);
  const [empFullName, setEmpFullName] = useState('');
  const [empUsername, setEmpUsername] = useState('');
  const [empEmail, setEmpEmail] = useState('');
  const [empOtpSent, setEmpOtpSent] = useState(false);
  const [empOtpCooldown, setEmpOtpCooldown] = useState(0);
  const [empVerificationToken, setEmpVerificationToken] = useState<string | null>(null);
  const [empOtpBusy, setEmpOtpBusy] = useState(false);
  const [empOtpError, setEmpOtpError] = useState<string | null>(null);
  const [empSuccessMsg, setEmpSuccessMsg] = useState<string | null>(null);
  const [empPassword, setEmpPassword] = useState('');
  const [empRole, setEmpRole] = useState<'admin' | 'manager' | 'storekeeper' | 'clerk' | 'auditor'>('storekeeper');
  const [empBranchId, setEmpBranchId] = useState('');
  const [empDeptId] = useState('');
  const [empPermRegister, setEmpPermRegister] = useState(true);
  const [empPermEdit, setEmpPermEdit] = useState(false);
  const [empPermCollect, setEmpPermCollect] = useState(true);
  const [empPermReports, setEmpPermReports] = useState(false);
  const [empPermAllBranches, setEmpPermAllBranches] = useState(false);

  // Account Security: Username & Verified Email Change
  const [accountUsername, setAccountUsername] = useState(user?.username || '');
  const [usernameSaving, setUsernameSaving] = useState(false);
  const [usernameMsg, setUsernameMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [newEmailInput, setNewEmailInput] = useState('');
  const [emailOtpSent, setEmailOtpSent] = useState(false);
  const [emailOtpCooldown, setEmailOtpCooldown] = useState(0);
  const [emailChangeToken, setEmailChangeToken] = useState<string | null>(null);
  const [emailChangeBusy, setEmailChangeBusy] = useState(false);
  const [emailChangeMsg, setEmailChangeMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Audit Logs
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  // Owner Password Change Form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  // Employee Deletion Modal State
  const [employeeToDelete, setEmployeeToDelete] = useState<User | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;

    const headers = {
      'x-user-id': user.id,
      'x-company-id': user.companyId,
    };

    fetch('/api/departments', { headers })
      .then((r) => r.json())
      .then((d) => setDepartments(d.departments || []));

    fetch('/api/employees', { headers })
      .then((r) => r.json())
      .then((d) => setEmployees(d.employees || []));

    if (user.role === 'admin' || user.role === 'auditor') {
      fetch('/api/audit-logs', { headers })
        .then((r) => r.json())
        .then((d) => setAuditLogs(d.auditLogs || []));
    }
  }, [user]);

  useEffect(() => {
    setAccountUsername(user?.username || '');
  }, [user?.username]);

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    if (!company) return;
    setCompName(company.name || '');
    setCompProfile(company.profile || '');
    setCompAddress(company.address || '');
    setCompPhone(company.contactPhone || '');
    setCompState(company.state || 'Lagos');
    setCompCac(company.cacNumber || '');
  }, [company]);

  useEffect(() => {
    if (empOtpCooldown <= 0 && emailOtpCooldown <= 0) return;
    const t = setInterval(() => {
      setEmpOtpCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
      setEmailOtpCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [empOtpCooldown, emailOtpCooldown]);

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setCompSaveError(null);

    if (isPlaceholderAddress(compAddress)) {
      setCompSaveError(
        'Please enter a complete Headquarters Address (street, area, and city) before saving.'
      );
      return;
    }

    try {
      const res = await fetch('/api/company', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
        body: JSON.stringify({
          name: compName.trim(),
          profile: compProfile.trim(),
          address: compAddress.trim(),
          contactPhone: compPhone.trim(),
          state: compState,
          cacNumber: compCac.trim(),
        }),
      });

      const data = await res.json();
      if (res.ok && data.company) {
        updateCompany(data.company);
        setCompSavedMsg(true);
        setTimeout(() => setCompSavedMsg(false), 3000);
      } else {
        setCompSaveError(data.error || 'Failed to save company settings.');
      }
    } catch {
      setCompSaveError('Failed to save company settings. Please check your connection.');
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBranchName.trim() || !newBranchCode.trim() || !user) return;
    setBranchFormMsg(null);

    if (isPlaceholderAddress(newBranchAddress)) {
      setBranchFormMsg({
        type: 'error',
        text: 'Full Branch Address is required (street, area, and city) and cannot be a placeholder.',
      });
      return;
    }
    if (!isValidPhoneNumberInput(newBranchPhone)) {
      setBranchFormMsg({
        type: 'error',
        text: 'Please enter a valid Branch Contact Phone number.',
      });
      return;
    }

    try {
      const res = await fetch('/api/branches', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
        body: JSON.stringify({
          name: newBranchName.trim(),
          code: newBranchCode.trim().toUpperCase(),
          address: newBranchAddress.trim(),
          state: newBranchState,
          phone: newBranchPhone.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.branch) {
        refreshData();
        setNewBranchName('');
        setNewBranchCode('');
        setNewBranchAddress('');
        setNewBranchPhone('');
        setBranchFormMsg({ type: 'success', text: `Branch "${data.branch.name}" added successfully.` });
        setTimeout(() => setBranchFormMsg(null), 4000);
      } else {
        setBranchFormMsg({ type: 'error', text: data.error || 'Failed to create branch.' });
      }
    } catch {
      setBranchFormMsg({ type: 'error', text: 'Failed to create branch. Please try again.' });
    }
  };

  const handleOpenEditBranch = (b: Branch) => {
    setEditingBranch(b);
    setEditBranchName(b.name);
    setEditBranchCode(b.code);
    setEditBranchAddress(b.address || '');
    setEditBranchState(b.state || 'Lagos');
    setEditBranchPhone(b.phone || '');
    setEditBranchStatus(b.status || 'active');
    setBranchActionError(null);
  };

  const handleUpdateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBranch || !user) return;
    if (isPlaceholderAddress(editBranchAddress)) {
      setBranchActionError(
        'Full Branch Address is required (street, area, and city) and cannot be blank or a generic placeholder.'
      );
      return;
    }
    if (!isValidPhoneNumberInput(editBranchPhone)) {
      setBranchActionError('A valid Branch Contact Phone number is required.');
      return;
    }
    setBranchActionLoading(true);
    setBranchActionError(null);

    try {
      const res = await fetch(`/api/branches/${editingBranch.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
        body: JSON.stringify({
          name: editBranchName.trim(),
          code: editBranchCode.trim().toUpperCase(),
          address: editBranchAddress.trim(),
          state: editBranchState,
          phone: editBranchPhone.trim(),
          status: editBranchStatus,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to update branch.');
      }

      refreshData();
      setEditingBranch(null);
    } catch (err: any) {
      setBranchActionError(err.message || 'Error updating branch');
    } finally {
      setBranchActionLoading(false);
    }
  };

  const confirmDeleteBranch = async () => {
    if (!branchToDelete || !user) return;
    setBranchActionLoading(true);
    setBranchActionError(null);

    try {
      const res = await fetch(`/api/branches/${branchToDelete.id}`, {
        method: 'DELETE',
        headers: {
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to delete branch.');
      }

      refreshData();
      setBranchToDelete(null);
    } catch (err: any) {
      setBranchActionError(err.message || 'Error deleting branch');
    } finally {
      setBranchActionLoading(false);
    }
  };

  const formatVerifierError = (err: any): string => {
    const code = String(err?.code || '');
    const rawMsg = String(err?.message || '');
    if (code === 'auth/operation-not-allowed') {
      return 'Email verification is temporarily unavailable. Please try again later or contact support.';
    }
    if (code === 'auth/too-many-requests') {
      return 'Too many verification requests. Please wait a minute and check the inbox or spam folder.';
    }
    if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
      return 'A verification link was already sent to this email—check the inbox or spam folder, or enter the same password used earlier to resend.';
    }
    if (
      code === 'auth/network-request-failed' ||
      code === 'auth/internal-error' ||
      /DB_TIMEOUT|timeout|network|fetch|internal/i.test(rawMsg)
    ) {
      return 'Network error—please check your connection and try again.';
    }
    if (/firebase|auth\//i.test(rawMsg)) {
      return 'Unable to send verification email right now. Please try again.';
    }
    return rawMsg || 'Failed to send verification email. Please try again.';
  };

  const handleSendEmpOtp = async () => {
    setEmpOtpError(null);
    const cleanEmail = empEmail.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setEmpOtpError('Enter a valid employee email before sending verification.');
      return;
    }
    if (!empPassword || empPassword.length < 6) {
      setEmpOtpError('Enter the employee temporary password (at least 6 characters) below before sending verification.');
      return;
    }
    setEmpOtpBusy(true);
    try {
      const checkRes = await fetch('/api/auth/check-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail }),
      });
      const checkData = await checkRes.json();
      if (!checkRes.ok || !checkData.available) {
        setEmpOtpError(checkData.error || 'An employee with this email already exists.');
        return;
      }

      const verifierAuth = getVerifierAuth();
      let fbUser =
        verifierAuth.currentUser && (verifierAuth.currentUser.email || '').toLowerCase() === cleanEmail
          ? verifierAuth.currentUser
          : null;

      if (!fbUser) {
        try {
          const cred = await createUserWithEmailAndPassword(verifierAuth, cleanEmail, empPassword);
          fbUser = cred.user;
        } catch (err: any) {
          if (err?.code === 'auth/email-already-in-use') {
            const cred = await signInWithEmailAndPassword(verifierAuth, cleanEmail, empPassword);
            fbUser = cred.user;
          } else {
            throw err;
          }
        }
      }

      await fbUser.reload();
      if (fbUser.emailVerified) {
        const token = await fbUser.getIdToken(true);
        setEmpVerificationToken(token);
        setEmpOtpSent(true);
        return;
      }

      await sendEmailVerification(fbUser);
      setEmpOtpSent(true);
      setEmpOtpCooldown(60);
    } catch (err: any) {
      setEmpOtpError(formatVerifierError(err));
    } finally {
      setEmpOtpBusy(false);
    }
  };

  const handleVerifyEmpOtp = async () => {
    setEmpOtpError(null);
    setEmpOtpBusy(true);
    try {
      const verifierAuth = getVerifierAuth();
      const cleanEmail = empEmail.trim().toLowerCase();
      let fbUser =
        verifierAuth.currentUser && (verifierAuth.currentUser.email || '').toLowerCase() === cleanEmail
          ? verifierAuth.currentUser
          : null;

      if (!fbUser && empPassword.length >= 6) {
        try {
          const cred = await signInWithEmailAndPassword(verifierAuth, cleanEmail, empPassword);
          fbUser = cred.user;
        } catch {
          // ignore
        }
      }

      if (!fbUser) {
        setEmpOtpError('Send the verification link first.');
        return;
      }

      await fbUser.reload();
      if (!fbUser.emailVerified) {
        setEmpOtpError('Employee has not clicked the verification link yet. Ask them to check their inbox or spam folder.');
        return;
      }
      const token = await fbUser.getIdToken(true);
      setEmpVerificationToken(token);
    } catch (err: any) {
      setEmpOtpError(formatVerifierError(err));
    } finally {
      setEmpOtpBusy(false);
    }
  };

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!empFullName.trim() || !empEmail.trim() || !empPassword.trim() || !user) return;
    if (!empVerificationToken) {
      setEmpOtpError('Please verify the employee email address first.');
      return;
    }

    try {
      const res = await fetch('/api/employees', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
        body: JSON.stringify({
          fullName: empFullName.trim(),
          username: empUsername.trim().toLowerCase() || undefined,
          email: empEmail.trim().toLowerCase(),
          firebaseIdToken: empVerificationToken,
          password: empPassword,
          role: empRole,
          branchId: empBranchId || branches[0]?.id,
          departmentId: empDeptId || departments[0]?.id,
          permissions: {
            canRegister: empPermRegister,
            canEdit: empPermEdit,
            canCollect: empPermCollect,
            canViewReports: empPermReports,
            canAccessAllBranches: empPermAllBranches,
            canManageEmployees: empRole === 'admin',
            canManageSettings: empRole === 'admin',
          },
        }),
      });

      const data = await res.json();
      if (res.ok && data.employee) {
        setEmployees((prev) => [...prev, data.employee]);
        setEmpFullName('');
        setEmpUsername('');
        setEmpEmail('');
        setEmpOtpSent(false);
        setEmpVerificationToken(null);
        setEmpOtpError(null);
        setEmpPassword('');
        try {
          await signOut(getVerifierAuth());
        } catch {
          // ignore
        }
        setEmpSuccessMsg('Employee account created successfully.');
        setTimeout(() => setEmpSuccessMsg(null), 4000);
      } else {
        setEmpOtpError(data.error || 'Failed to create employee');
      }
    } catch (e) {
      setEmpOtpError('Error creating employee');
    }
  };

  const handleUpdateUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setUsernameMsg(null);
    setUsernameSaving(true);
    try {
      const res = await fetch('/api/auth/username', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
        body: JSON.stringify({ username: accountUsername.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Unable to update STOQWISE username.');
      }
      updateUser(data.user);
      setUsernameMsg({ type: 'success', text: `STOQWISE username saved as @${data.user.username}.` });
    } catch (err: any) {
      setUsernameMsg({ type: 'error', text: err.message || 'Failed to save username.' });
    } finally {
      setUsernameSaving(false);
    }
  };

  const handleSendChangeEmailOtp = async () => {
    setEmailChangeMsg(null);
    const cleanEmail = newEmailInput.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setEmailChangeMsg({ type: 'error', text: 'Enter a valid new email address first.' });
      return;
    }
    setEmailChangeBusy(true);
    try {
      const checkRes = await fetch('/api/auth/check-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail }),
      });
      const checkData = await checkRes.json();
      if (!checkRes.ok || !checkData.available) {
        throw new Error(checkData.error || 'An account with this email address already exists.');
      }

      const verifierAuth = getVerifierAuth();
      const randBytes = new Uint8Array(12);
      crypto.getRandomValues(randBytes);
      const ephemeralPass = Array.from(randBytes, (b) => b.toString(16).padStart(2, '0')).join('');

      let fbUser =
        verifierAuth.currentUser && (verifierAuth.currentUser.email || '').toLowerCase() === cleanEmail
          ? verifierAuth.currentUser
          : null;

      if (!fbUser) {
        const cred = await createUserWithEmailAndPassword(verifierAuth, cleanEmail, ephemeralPass);
        fbUser = cred.user;
      }

      await fbUser.reload();
      if (fbUser.emailVerified) {
        const token = await fbUser.getIdToken(true);
        setEmailChangeToken(token);
        setEmailOtpSent(true);
        setEmailChangeMsg({ type: 'success', text: 'New email verified and ready to save.' });
        return;
      }

      await sendEmailVerification(fbUser);
      setEmailOtpSent(true);
      setEmailOtpCooldown(60);
      setEmailChangeMsg({
        type: 'success',
        text: `Verification link sent to ${cleanEmail}. Click the link in your inbox, then tap "Check Verification".`,
      });
    } catch (err: any) {
      setEmailChangeMsg({ type: 'error', text: formatVerifierError(err) });
    } finally {
      setEmailChangeBusy(false);
    }
  };

  const handleVerifyChangeEmailOtp = async () => {
    setEmailChangeMsg(null);
    setEmailChangeBusy(true);
    try {
      const verifierAuth = getVerifierAuth();
      const cleanEmail = newEmailInput.trim().toLowerCase();
      const fbUser = verifierAuth.currentUser;
      if (!fbUser || (fbUser.email || '').toLowerCase() !== cleanEmail) {
        throw new Error('Click "Send Verification Link" first.');
      }
      await fbUser.reload();
      if (!fbUser.emailVerified) {
        throw new Error('Email not verified yet. Open the verification link in your inbox and click Check Verification again.');
      }
      const token = await fbUser.getIdToken(true);
      setEmailChangeToken(token);
      setEmailChangeMsg({ type: 'success', text: 'New email verified. Click "Confirm & Update Email" below.' });
    } catch (err: any) {
      setEmailChangeMsg({ type: 'error', text: err.message || 'Verification failed.' });
    } finally {
      setEmailChangeBusy(false);
    }
  };

  const handleSubmitEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !emailChangeToken) return;
    setEmailChangeMsg(null);
    setEmailChangeBusy(true);
    try {
      const res = await fetch('/api/auth/change-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
        body: JSON.stringify({
          newEmail: newEmailInput.trim().toLowerCase(),
          firebaseIdToken: emailChangeToken,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to update email address.');
      }
      updateUser(data.user);
      setNewEmailInput('');
      setEmailOtpSent(false);
      setEmailChangeToken(null);
      try {
        await signOut(getVerifierAuth());
      } catch {
        // ignore
      }
      setEmailChangeMsg({ type: 'success', text: `Account email updated to ${data.user.email}.` });
    } catch (err: any) {
      setEmailChangeMsg({ type: 'error', text: err.message || 'Unable to change email.' });
    } finally {
      setEmailChangeBusy(false);
    }
  };

  const toggleEmployeeStatus = async (emp: User) => {
    const nextStatus = emp.status === 'active' ? 'inactive' : 'active';
    try {
      const res = await fetch(`/api/employees/${emp.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user?.id || '',
          'x-company-id': user?.companyId || '',
        },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (res.ok) {
        setEmployees((prev) =>
          prev.map((e) => (e.id === emp.id ? { ...e, status: nextStatus } : e))
        );
      }
    } catch (e) {}
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    setPasswordSuccess(null);

    if (!currentPassword) {
      setPasswordError('Please enter your current password.');
      return;
    }

    if (!newPassword || newPassword.length < 6) {
      setPasswordError('New password must be at least 6 characters long.');
      return;
    }

    if (newPassword !== confirmNewPassword) {
      setPasswordError('New password and confirm password do not match.');
      return;
    }

    setPasswordLoading(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user?.id || '',
          'x-company-id': user?.companyId || '',
        },
        body: JSON.stringify({
          currentPassword,
          newPassword,
          confirmNewPassword,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to update password.');
      }

      setPasswordSuccess('Password has been successfully updated.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
    } catch (err: any) {
      setPasswordError(err.message || 'Error updating password.');
    } finally {
      setPasswordLoading(false);
    }
  };

  const confirmDeleteEmployee = async () => {
    if (!employeeToDelete || !user) return;
    setDeleteLoading(true);
    setDeleteError(null);

    try {
      const res = await fetch(`/api/employees/${employeeToDelete.id}`, {
        method: 'DELETE',
        headers: {
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to delete employee account.');
      }

      setEmployees((prev) => prev.filter((e) => e.id !== employeeToDelete.id));
      setEmployeeToDelete(null);
    } catch (err: any) {
      setDeleteError(err.message || 'Error deleting employee.');
    } finally {
      setDeleteLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Deep Navy Architectural Header & Tabs */}
      <div className="rounded-3xl bg-stoq-navy-mesh text-white p-6 sm:p-7 shadow-lg shadow-[#101C36]/15 space-y-5">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#FF922E] flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF922E]" />
            <span>Administration</span>
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight mt-1">
            Administration &amp; Workspace Settings
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 mt-1">
            Manage company identity, operational terminals, employee access, security, and audit trails.
          </p>
        </div>

        <div className="bg-white/10 p-1.5 rounded-2xl border border-white/15 inline-flex flex-wrap gap-1 max-w-full">
          {[
            { id: 'company', label: 'Company Profile', icon: Building2 },
            { id: 'branches', label: `Branches (${branches.length}${subscription?.maxBranches ? `/${subscription.maxBranches}` : ''})`, icon: MapPin },
            { id: 'employees', label: `Employees (${employees.length}${subscription?.maxWorkers ? `/${subscription.maxWorkers}` : ''})`, icon: Users },
            { id: 'security', label: 'Account Security', icon: Key },
            { id: 'audit', label: 'Audit Trails', icon: History },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as any)}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer tabular-nums ${
                  isActive
                    ? 'bg-[#2457D6] text-white shadow-sm'
                    : 'text-slate-200 hover:text-white hover:bg-white/10'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-[#FF922E]' : ''}`} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 1. COMPANY PROFILE */}
      {activeTab === 'company' && (
        <div className="bg-white p-6 sm:p-7 rounded-3xl border border-[#DCE6FA] w-full space-y-5 shadow-xs">
          <div>
            <h2 className="text-base font-bold text-[#101C36]">Custom Company Settings</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Displayed on waybills, printed customer receipts, and terminal portals.
            </p>
          </div>

          {isPlaceholderAddress(company?.address) && (
            <div className="bg-amber-50 border border-amber-300 text-amber-950 px-4 py-3 rounded-xl text-xs font-medium flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                <strong>Headquarters Address required:</strong> Enter your full Headquarters Address below so STOQWISE can include it in Headquarters Automated SMS and WhatsApp arrival notices.
              </span>
            </div>
          )}

          {compSavedMsg && (
            <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2">
              <Check className="w-4 h-4 text-emerald-600" />
              <span>Company settings saved successfully.</span>
            </div>
          )}

          {compSaveError && (
            <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{compSaveError}</span>
            </div>
          )}

          <form onSubmit={handleSaveCompany} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                Company Legal Name *
              </label>
              <input
                type="text"
                required
                value={compName}
                onChange={(e) => setCompName(e.target.value)}
                className={`${FIELD_INPUT} font-semibold`}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                Business Profile &amp; Mission
              </label>
              <textarea
                rows={2}
                value={compProfile}
                onChange={(e) => setCompProfile(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  Headquarters Address *
                </label>
                <input
                  type="text"
                  required
                  value={compAddress}
                  onChange={(e) => setCompAddress(e.target.value)}
                  placeholder="e.g. 24 Ikorodu Road, Yaba, Lagos"
                  className={FIELD_INPUT}
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Used for Headquarters parcel collection in Automated SMS and WhatsApp arrival notices.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  State / Territory
                </label>
                <input
                  type="text"
                  value={compState}
                  onChange={(e) => setCompState(e.target.value)}
                  className={FIELD_INPUT}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  Official Phone Contact
                </label>
                <input
                  type="tel"
                  value={compPhone}
                  onChange={(e) => setCompPhone(e.target.value)}
                  className={FIELD_INPUT}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  CAC Registration Number (Optional)
                </label>
                <input
                  type="text"
                  value={compCac}
                  onChange={(e) => setCompCac(e.target.value)}
                  placeholder="e.g. RC-1049281"
                  className={`${FIELD_INPUT} font-mono`}
                />
              </div>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                className="px-6 py-2.5 min-h-[44px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] text-white rounded-xl text-sm font-bold transition-all cursor-pointer shadow-sm"
              >
                Save Company Settings
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 2. BRANCHES */}
      {activeTab === 'branches' && (
        <div className="space-y-6">
          <div className="bg-white p-6 sm:p-7 rounded-3xl border border-[#DCE6FA] w-full shadow-xs">
            <h3 className="font-bold text-base text-[#101C36] mb-1">Add Operational Branch / Terminal</h3>
            <p className="text-xs text-slate-500 mb-4">
              Configure stations, depots, and parcel hubs operated by your company.
              {subscription?.maxBranches
                ? ` Active branches: ${branches.filter((b) => b.status === 'active').length} of ${subscription.maxBranches} included on your ${subscription.subscriptionTier === 'business' ? 'STOQWISE BUSINESS' : 'STOQWISE PRO'} plan.`
                : ''}
            </p>

            <form onSubmit={handleCreateBranch} className="space-y-4">
              {branchFormMsg && (
                <div
                  className={`px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 border ${
                    branchFormMsg.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {branchFormMsg.type === 'success' ? (
                    <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  )}
                  <span>{branchFormMsg.text}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">Branch Name *</label>
                  <input
                    type="text"
                    required
                    value={newBranchName}
                    onChange={(e) => setNewBranchName(e.target.value)}
                    placeholder="e.g. Lagos Jibowu Express Hub"
                    className={FIELD_INPUT}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">Branch Code *</label>
                  <input
                    type="text"
                    required
                    value={newBranchCode}
                    onChange={(e) => setNewBranchCode(e.target.value.toUpperCase())}
                    placeholder="e.g. LOS-JIB"
                    className={`${FIELD_INPUT} font-mono uppercase`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">Full Branch Address *</label>
                  <input
                    type="text"
                    required
                    value={newBranchAddress}
                    onChange={(e) => setNewBranchAddress(e.target.value)}
                    placeholder="e.g. 15 Aba-Owerri Road, Aba"
                    className={FIELD_INPUT}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">State / Territory *</label>
                  <select
                    value={newBranchState}
                    onChange={(e) => setNewBranchState(e.target.value)}
                    className={FIELD_INPUT}
                  >
                    {NIGERIAN_STATES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">Contact Phone *</label>
                  <input
                    type="tel"
                    required
                    value={newBranchPhone}
                    onChange={(e) => setNewBranchPhone(e.target.value)}
                    placeholder="+234..."
                    className={FIELD_INPUT}
                  />
                </div>
              </div>

              <button
                type="submit"
                className="px-5 py-2.5 min-h-[44px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] text-white text-xs font-bold rounded-xl transition-all cursor-pointer shadow-sm"
              >
                Add Branch Terminal
              </button>
            </form>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {branches.map((b) => {
              const isHq = isHeadquartersBranch(b);
              const displayedAddress = isHq
                ? isPlaceholderAddress(company?.address)
                  ? ''
                  : (company?.address || '').trim()
                : isPlaceholderAddress(b.address)
                ? ''
                : (b.address || '').trim();
              return (
              <div
                key={b.id}
                className="bg-white p-5 rounded-2xl border border-[#DCE6FA] flex flex-col justify-between gap-4 hover:border-[#2457D6]/40 hover:shadow-md transition-all"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-xs font-bold text-[#2457D6] bg-[#EEF4FF] border border-[#C5D6F5] px-2.5 py-0.5 rounded-lg">
                        {b.code}
                      </span>
                      {isHq && (
                        <span className="text-[10px] font-bold uppercase tracking-wide bg-[#FFF4E8] text-[#B85908] border border-[#FDBA74] px-2 py-0.5 rounded-md">
                          Headquarters
                        </span>
                      )}
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs font-bold ${
                        b.status === 'active' ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          b.status === 'active' ? 'bg-emerald-600' : 'bg-slate-400'
                        }`}
                      />
                      <span>{b.status === 'active' ? 'Active Hub' : 'Inactive'}</span>
                    </span>
                  </div>
                  <h4 className="font-bold text-base text-[#101C36] pt-1">{b.name}</h4>
                  {displayedAddress ? (
                    <p className="text-xs text-slate-600">{displayedAddress}</p>
                  ) : (
                    <p className="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
                      {isHq
                        ? 'HQ address missing — complete in Company Profile'
                        : 'Branch address missing — edit branch to complete'}
                    </p>
                  )}
                  <p className="text-xs text-slate-600 font-semibold">{b.state || 'Lagos'}</p>
                  {b.phone && (
                    <p className="text-xs text-slate-600 font-medium flex items-center gap-1.5 tabular-nums">
                      <Phone className="w-3 h-3 text-[#2457D6]" />
                      <span>{b.phone}</span>
                    </p>
                  )}
                </div>

                <div className="pt-3 border-t border-[#DCE6FA] flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenEditBranch(b)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#EEF4FF] hover:bg-[#DCE6FA] text-[#101C36] text-xs font-bold transition-colors cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5 text-[#2457D6]" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBranchToDelete(b);
                      setBranchActionError(null);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 text-xs font-bold transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. EMPLOYEES & PERMISSIONS */}
      {activeTab === 'employees' && (
        <div className="space-y-6">
          <div className="bg-white p-6 sm:p-7 rounded-3xl border border-[#DCE6FA] w-full shadow-xs">
            <h3 className="font-bold text-base text-[#101C36] mb-1">Create Employee Account</h3>
            <p className="text-xs text-slate-500 mb-4">
              Assign login credentials, company role, assigned branch, and operational permissions.
              {subscription?.maxWorkers
                ? ` Active workers: ${employees.filter((e) => e.status === 'active').length} of ${subscription.maxWorkers} included on your ${subscription.subscriptionTier === 'business' ? 'STOQWISE BUSINESS' : 'STOQWISE PRO'} plan.`
                : ''}
            </p>

            <form onSubmit={handleCreateEmployee} className="space-y-5">
              {empSuccessMsg && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{empSuccessMsg}</span>
                </div>
              )}
              {empOtpError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{empOtpError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={empFullName}
                    onChange={(e) => setEmpFullName(e.target.value)}
                    placeholder="e.g. Nkechi Eze"
                    className={FIELD_INPUT}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">
                    STOQWISE Username (Optional)
                  </label>
                  <input
                    type="text"
                    value={empUsername}
                    onChange={(e) => setEmpUsername(e.target.value.toLowerCase())}
                    placeholder="e.g. nkechi_lagos"
                    className={`${FIELD_INPUT} font-mono`}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-[#101C36]">
                  Login Email * (Verification Required)
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="email"
                    required
                    value={empEmail}
                    onChange={(e) => {
                      setEmpEmail(e.target.value);
                      setEmpVerificationToken(null);
                      setEmpOtpSent(false);
                    }}
                    placeholder="nkechi@company.ng"
                    className={`${FIELD_INPUT} flex-1`}
                  />
                  <button
                    type="button"
                    onClick={handleSendEmpOtp}
                    disabled={empOtpBusy || empOtpCooldown > 0 || !empEmail.trim() || !!empVerificationToken}
                    className="px-4 py-2 min-h-[44px] bg-[#101C36] text-white text-xs font-bold rounded-xl disabled:bg-slate-200 disabled:text-slate-500 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {empVerificationToken
                      ? 'Verified'
                      : empOtpBusy
                      ? 'Sending...'
                      : empOtpCooldown > 0
                      ? `Resend (${empOtpCooldown}s)`
                      : empOtpSent
                      ? 'Resend Link'
                      : 'Send Verification Link'}
                  </button>
                </div>

                {empOtpSent && !empVerificationToken && (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-2 p-2.5 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5]">
                    <span className="text-xs text-[#101C36]">
                      Verification link sent. After the employee clicks the link, confirm below:
                    </span>
                    <button
                      type="button"
                      onClick={handleVerifyEmpOtp}
                      disabled={empOtpBusy}
                      className="px-4 py-2 min-h-[40px] bg-[#2457D6] text-white text-xs font-bold rounded-xl disabled:bg-slate-200 disabled:text-slate-500 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {empOtpBusy ? 'Checking...' : 'Check Verification'}
                    </button>
                  </div>
                )}

                {empVerificationToken && (
                  <p className="text-xs font-bold text-emerald-700 flex items-center gap-1.5">
                    <Check className="w-4 h-4" />
                    <span>Employee email verified.</span>
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">Password *</label>
                  <PasswordInput
                    required
                    value={empPassword}
                    onChange={(e) => setEmpPassword(e.target.value)}
                    placeholder="Initial password"
                    className={FIELD_INPUT}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">Assigned Role</label>
                  <select
                    value={empRole}
                    onChange={(e) => setEmpRole(e.target.value as any)}
                    className={`${FIELD_INPUT} capitalize`}
                  >
                    <option value="storekeeper">Storekeeper</option>
                    <option value="clerk">Parcel Clerk</option>
                    <option value="manager">Branch Manager</option>
                    <option value="auditor">Auditor</option>
                    <option value="admin">Administrator</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">Primary Branch</label>
                  <select
                    value={empBranchId}
                    onChange={(e) => setEmpBranchId(e.target.value)}
                    className={FIELD_INPUT}
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} [{b.code}]
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="pt-4 border-t border-[#DCE6FA] space-y-2.5">
                <span className="text-xs font-bold text-[#101C36] block">
                  Operational Permissions
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-slate-700">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={empPermRegister}
                      onChange={(e) => setEmpPermRegister(e.target.checked)}
                      className="rounded text-[#2457D6] border-slate-400"
                    />
                    <span>Can register new consignments</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={empPermEdit}
                      onChange={(e) => setEmpPermEdit(e.target.checked)}
                      className="rounded text-[#2457D6] border-slate-400"
                    />
                    <span>Can edit parcel records</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={empPermCollect}
                      onChange={(e) => setEmpPermCollect(e.target.checked)}
                      className="rounded text-[#2457D6] border-slate-400"
                    />
                    <span>Can record parcel collections</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={empPermReports}
                      onChange={(e) => setEmpPermReports(e.target.checked)}
                      className="rounded text-[#2457D6] border-slate-400"
                    />
                    <span>Can access business reports</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={empPermAllBranches}
                      onChange={(e) => setEmpPermAllBranches(e.target.checked)}
                      className="rounded text-[#2457D6] border-slate-400"
                    />
                    <span>Can access all branches (company-wide)</span>
                  </label>
                </div>
              </div>

              <button
                type="submit"
                disabled={!empVerificationToken}
                className="px-5 py-2.5 min-h-[44px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] disabled:from-slate-200 disabled:to-slate-200 disabled:text-slate-500 text-white text-xs font-bold rounded-xl transition-all cursor-pointer disabled:cursor-not-allowed shadow-sm"
              >
                Create Employee Account
              </button>
            </form>
          </div>

          {/* Employee Accounts Table */}
          <div className="bg-white rounded-3xl border border-[#DCE6FA] overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#EEF4FF] text-slate-600 text-[11px] uppercase font-bold tracking-wider border-b border-[#DCE6FA]">
                  <tr>
                    <th className="py-3.5 px-6">Employee</th>
                    <th className="py-3.5 px-4">Role</th>
                    <th className="py-3.5 px-4">Branch</th>
                    <th className="py-3.5 px-4">Permissions</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF4FF]">
                  {employees.map((emp) => {
                    const br = branches.find((b) => b.id === emp.branchId);
                    const perms = [
                      emp.permissions.canRegister && 'Register',
                      emp.permissions.canCollect && 'Collect',
                      emp.permissions.canEdit && 'Edit',
                      emp.permissions.canViewReports && 'Reports',
                    ].filter(Boolean) as string[];

                    return (
                      <tr key={emp.id} className="hover:bg-[#EEF4FF]/65 transition-colors">
                        <td className="py-3.5 px-6">
                          <p className="font-bold text-[#101C36]">{emp.fullName}</p>
                          <p className="text-xs text-slate-500">{emp.email}</p>
                        </td>
                        <td className="py-3.5 px-4 capitalize font-semibold text-[#101C36]">
                          {emp.role}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600">
                          {br?.name || 'All Branches'}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600">
                          {perms.length > 0 ? perms.join(' · ') : 'View only'}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs font-bold capitalize ${
                              emp.status === 'active' ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            <span
                              className={`w-2 h-2 rounded-full ${
                                emp.status === 'active' ? 'bg-emerald-600' : 'bg-rose-600'
                              }`}
                            />
                            <span>{emp.status}</span>
                          </span>
                        </td>
                        <td className="py-3.5 px-6 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => toggleEmployeeStatus(emp)}
                              className={`text-xs font-bold px-3 py-1.5 rounded-xl border transition-colors cursor-pointer ${
                                emp.status === 'active'
                                  ? 'bg-[#FFF7ED] text-[#B85908] border-[#FDBA74] hover:bg-[#FFEDD5]'
                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                              }`}
                            >
                              {emp.status === 'active' ? 'Deactivate' : 'Activate'}
                            </button>

                            {user?.role === 'admin' && emp.id !== user.id && (
                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteError(null);
                                  setEmployeeToDelete(emp);
                                }}
                                className="text-xs font-bold px-2.5 py-1.5 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 transition-colors inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Delete</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Employee Deletion Confirmation Modal */}
          {employeeToDelete && (
            <ModalPortal onClose={() => !deleteLoading && setEmployeeToDelete(null)}>
              <div
                onClick={() => !deleteLoading && setEmployeeToDelete(null)}
                role="dialog"
                aria-modal="true"
                className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-[#101C36]/65 backdrop-blur-xs overflow-hidden"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="bg-white rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto overscroll-contain p-6 shadow-2xl border border-[#DCE6FA] space-y-4 animate-stoq-modal"
                >
                <div className="flex items-start gap-3">
                  <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-600 rounded-xl shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-[#101C36]">
                      Delete Employee &amp; Revoke Access?
                    </h3>
                    <p className="text-xs text-slate-500 mt-1">
                      <span className="font-bold text-[#101C36]">{employeeToDelete.fullName}</span> ({employeeToDelete.email})
                    </p>
                  </div>
                </div>

                <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 space-y-1">
                  <p className="font-bold">Operational Safeguards:</p>
                  <ul className="list-disc pl-4 space-y-0.5">
                    <li>Access is revoked immediately and active sessions invalidated.</li>
                    <li>Historical parcel records, consignments, and receipts remain preserved.</li>
                  </ul>
                </div>

                {deleteError && (
                  <p className="text-xs text-rose-600 font-semibold">{deleteError}</p>
                )}

                <div className="flex gap-2.5 pt-2 border-t border-[#DCE6FA]">
                  <button
                    type="button"
                    onClick={() => {
                      if (!deleteLoading) setEmployeeToDelete(null);
                    }}
                    disabled={deleteLoading}
                    className="flex-1 py-2.5 px-4 min-h-[42px] rounded-xl bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] font-bold text-xs transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={confirmDeleteEmployee}
                    disabled={deleteLoading}
                    className="flex-1 py-2.5 px-4 min-h-[42px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {deleteLoading ? 'Revoking...' : 'Confirm & Delete'}
                  </button>
                </div>
                </div>
              </div>
            </ModalPortal>
          )}
        </div>
      )}

      {/* 4. OWNER ACCOUNT & SECURITY */}
      {activeTab === 'security' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* STOQWISE Username Card */}
            <div className="bg-white p-6 rounded-3xl border border-[#DCE6FA] space-y-4 shadow-xs">
              <div>
                <h2 className="text-base font-bold text-[#101C36]">STOQWISE Username (Optional)</h2>
                <p className="text-xs text-slate-500 mt-1">
                  Optional account handle. Referral partner usernames are registered in the Referral Portal.
                </p>
              </div>
              {usernameMsg && (
                <div
                  className={`p-3 rounded-xl text-xs font-semibold ${
                    usernameMsg.type === 'success'
                      ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border border-rose-200 text-rose-800'
                  }`}
                >
                  {usernameMsg.text}
                </div>
              )}
              <form onSubmit={handleUpdateUsername} className="space-y-3">
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={30}
                  value={accountUsername}
                  onChange={(e) => setAccountUsername(e.target.value.toLowerCase())}
                  placeholder="e.g. ogadinma_chinez"
                  className={`${FIELD_INPUT} font-mono`}
                />
                <button
                  type="submit"
                  disabled={usernameSaving}
                  className="px-5 py-2.5 min-h-[42px] bg-[#101C36] text-white font-bold text-xs rounded-xl cursor-pointer"
                >
                  {usernameSaving ? 'Saving...' : 'Save Username'}
                </button>
              </form>
            </div>

            {/* Verified Email Change */}
            <div className="bg-white p-6 rounded-3xl border border-[#DCE6FA] space-y-4 shadow-xs">
              <div>
                <h2 className="text-base font-bold text-[#101C36]">Account Email Verification</h2>
                <p className="text-xs text-slate-500 mt-1">
                  Current email: <strong className="text-[#101C36]">{user?.email}</strong>
                </p>
              </div>
              {emailChangeMsg && (
                <div
                  className={`p-3 rounded-xl text-xs font-semibold ${
                    emailChangeMsg.type === 'success'
                      ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border border-rose-200 text-rose-800'
                  }`}
                >
                  {emailChangeMsg.text}
                </div>
              )}
              <form onSubmit={handleSubmitEmailChange} className="space-y-3">
                <div className="flex gap-2">
                  <input
                    type="email"
                    required
                    value={newEmailInput}
                    onChange={(e) => {
                      setNewEmailInput(e.target.value);
                      setEmailChangeToken(null);
                      setEmailOtpSent(false);
                    }}
                    placeholder="New email address"
                    className={`${FIELD_INPUT} flex-1`}
                  />
                  <button
                    type="button"
                    onClick={handleSendChangeEmailOtp}
                    disabled={emailChangeBusy || emailOtpCooldown > 0 || !newEmailInput.trim() || !!emailChangeToken}
                    className="px-4 py-2 min-h-[44px] bg-[#101C36] text-white text-xs font-bold rounded-xl disabled:bg-slate-200 disabled:text-slate-500 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {emailChangeToken
                      ? 'Verified'
                      : emailChangeBusy
                      ? 'Sending...'
                      : emailOtpCooldown > 0
                      ? `Resend (${emailOtpCooldown}s)`
                      : emailOtpSent
                      ? 'Resend Link'
                      : 'Send Verification Link'}
                  </button>
                </div>

                {emailOtpSent && !emailChangeToken && (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-2 p-2.5 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5]">
                    <span className="text-xs text-[#101C36]">
                      Click the verification link in your new inbox, then check below:
                    </span>
                    <button
                      type="button"
                      onClick={handleVerifyChangeEmailOtp}
                      disabled={emailChangeBusy}
                      className="px-4 py-2 min-h-[40px] bg-[#2457D6] text-white text-xs font-bold rounded-xl cursor-pointer whitespace-nowrap"
                    >
                      {emailChangeBusy ? 'Checking...' : 'Check Verification'}
                    </button>
                  </div>
                )}

                {emailChangeToken && (
                  <button
                    type="submit"
                    disabled={emailChangeBusy}
                    className="px-5 py-2.5 min-h-[42px] bg-emerald-600 text-white font-bold text-xs rounded-xl cursor-pointer"
                  >
                    Confirm &amp; Update Email
                  </button>
                )}
              </form>
            </div>
          </div>

          <div className="bg-white p-6 sm:p-7 rounded-3xl border border-[#DCE6FA] w-full space-y-6 shadow-xs">
            <div>
              <h2 className="text-base font-bold text-[#101C36]">Change Account Password</h2>
              <p className="text-xs text-slate-500 mt-1">
                Update your account password using salted scrypt cryptography. Current password verification is required.
              </p>
            </div>

          {passwordSuccess && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm flex items-center gap-2.5">
              <Check className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="font-semibold">{passwordSuccess}</span>
            </div>
          )}

          {passwordError && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs sm:text-sm flex items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span className="font-semibold">{passwordError}</span>
            </div>
          )}

          <form onSubmit={handleChangePassword} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  Current Password *
                </label>
                <PasswordInput
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Enter your existing password"
                  leftIcon={<Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#2457D6] pointer-events-none z-10" />}
                  className="w-full pl-10 pr-11 py-2.5 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  New Password * (Min 6 chars)
                </label>
                <PasswordInput
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Enter new password"
                  leftIcon={<Key className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#2457D6] pointer-events-none z-10" />}
                  className="w-full pl-10 pr-11 py-2.5 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  Confirm New Password *
                </label>
                <PasswordInput
                  required
                  minLength={6}
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  leftIcon={<Key className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#2457D6] pointer-events-none z-10" />}
                  className="w-full pl-10 pr-11 py-2.5 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
                />
              </div>
            </div>

            <div className="pt-1">
              <button
                type="submit"
                disabled={passwordLoading}
                className="w-full sm:w-auto px-6 py-2.5 min-h-[44px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] disabled:bg-slate-300 text-white font-bold rounded-xl text-sm transition-all cursor-pointer shadow-sm"
              >
                {passwordLoading ? 'Updating Password...' : 'Change Password'}
              </button>
            </div>
          </form>

          <div className="pt-4 border-t border-[#DCE6FA] text-xs text-slate-500 space-y-1">
            <p className="font-bold text-[#101C36]">Security Notice</p>
            <p>
              Passwords are hashed with salted scrypt cryptography and never stored in plain text. Your role, branches, and company records remain unchanged.
            </p>
          </div>
          </div>
        </div>
      )}

      {/* 5. AUDIT TRAIL */}
      {activeTab === 'audit' && (
        <div className="bg-white rounded-3xl border border-[#DCE6FA] overflow-hidden shadow-xs">
          <div className="px-6 py-4 bg-[#EEF4FF] border-b border-[#DCE6FA]">
            <div>
              <h3 className="font-bold text-base text-[#101C36]">Audit Trails</h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Immutable audit records of registrations, updates, collections, and damage logs
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="bg-white text-slate-500 text-[11px] uppercase font-bold tracking-wider border-b border-[#DCE6FA]">
                <tr>
                  <th className="py-3.5 px-6">Timestamp</th>
                  <th className="py-3.5 px-4">Action</th>
                  <th className="py-3.5 px-4">Responsible User</th>
                  <th className="py-3.5 px-4">Entity</th>
                  <th className="py-3.5 px-6">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF4FF] text-xs">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-[#EEF4FF]/65 transition-colors">
                    <td className="py-3.5 px-6 text-slate-500 whitespace-nowrap tabular-nums">
                      {new Date(log.timestamp).toLocaleString()}
                    </td>
                    <td className="py-3.5 px-4 font-mono font-bold text-[#2457D6]">{log.action}</td>
                    <td className="py-3.5 px-4 font-bold text-[#101C36]">{log.userName}</td>
                    <td className="py-3.5 px-4 font-mono text-slate-500">{log.entityType}</td>
                    <td className="py-3.5 px-6 text-slate-700 max-w-md truncate">
                      {log.details || log.newValue || log.previousValue || 'Event logged'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* EDIT BRANCH MODAL */}
      {editingBranch && (
        <ModalPortal onClose={() => !branchActionLoading && setEditingBranch(null)}>
          <div
            onClick={() => !branchActionLoading && setEditingBranch(null)}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[100] bg-[#101C36]/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-hidden"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-md w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-[#DCE6FA] animate-stoq-modal"
            >
            <div className="px-6 py-4 bg-[#101C36] text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Edit2 className="w-4 h-4 text-[#FF922E]" />
                <h3 className="font-bold text-base text-white">Edit Branch Terminal</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingBranch(null)}
                className="p-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleUpdateBranch} className="p-6 space-y-4 text-xs overflow-y-auto flex-1 overscroll-contain">
              {branchActionError && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                  <span>{branchActionError}</span>
                </div>
              )}

              <div>
                <label className="block font-semibold text-[#101C36] mb-1">
                  Branch Legal Name *
                </label>
                <input
                  type="text"
                  required
                  value={editBranchName}
                  onChange={(e) => setEditBranchName(e.target.value)}
                  className={`${FIELD_INPUT} font-semibold`}
                />
              </div>

              <div>
                <label className="block font-semibold text-[#101C36] mb-1">
                  Branch Terminal Code *
                </label>
                <input
                  type="text"
                  required
                  value={editBranchCode}
                  onChange={(e) => setEditBranchCode(e.target.value.toUpperCase())}
                  className={`${FIELD_INPUT} font-mono uppercase font-bold`}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#101C36] mb-1">
                    State / Region *
                  </label>
                  <input
                    type="text"
                    required
                    value={editBranchState}
                    onChange={(e) => setEditBranchState(e.target.value)}
                    className={FIELD_INPUT}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#101C36] mb-1">
                    Contact Phone *
                  </label>
                  <input
                    type="tel"
                    required
                    value={editBranchPhone}
                    onChange={(e) => setEditBranchPhone(e.target.value)}
                    className={FIELD_INPUT}
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[#101C36] mb-1">
                  Full Branch Address *
                </label>
                <input
                  type="text"
                  required
                  value={editBranchAddress}
                  onChange={(e) => setEditBranchAddress(e.target.value)}
                  placeholder="Street, area, and city"
                  className={FIELD_INPUT}
                />
              </div>

              <div>
                <label className="block font-semibold text-[#101C36] mb-1">
                  Terminal Status
                </label>
                <select
                  value={editBranchStatus}
                  onChange={(e) => setEditBranchStatus(e.target.value as any)}
                  className={`${FIELD_INPUT} font-semibold capitalize`}
                >
                  <option value="active">Active Station Hub</option>
                  <option value="inactive">Inactive / Closed</option>
                </select>
              </div>

              <div className="flex gap-2.5 pt-3 border-t border-[#DCE6FA]">
                <button
                  type="button"
                  onClick={() => setEditingBranch(null)}
                  className="flex-1 py-2.5 px-4 min-h-[42px] rounded-xl bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] font-bold text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={branchActionLoading}
                  className="flex-1 py-2.5 px-4 min-h-[42px] rounded-xl bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] disabled:bg-slate-300 text-white font-bold text-xs cursor-pointer shadow-sm"
                >
                  {branchActionLoading ? 'Saving...' : 'Save Branch'}
                </button>
              </div>
            </form>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* DELETE BRANCH CONFIRMATION MODAL */}
      {branchToDelete && (
        <ModalPortal onClose={() => !branchActionLoading && setBranchToDelete(null)}>
          <div
            onClick={() => !branchActionLoading && setBranchToDelete(null)}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[100] bg-[#101C36]/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-hidden"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto overscroll-contain p-6 shadow-2xl border border-[#DCE6FA] space-y-4 animate-stoq-modal"
            >
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-600 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[#101C36]">Delete Operational Branch</h3>
                <p className="text-xs text-slate-600 mt-1">
                  Delete branch <span className="font-bold text-[#101C36]">{branchToDelete.name}</span> ({branchToDelete.code})?
                </p>
              </div>
            </div>

            <div className="p-3.5 bg-[#EEF4FF] rounded-xl text-xs text-slate-700 space-y-1 border border-[#C5D6F5]">
              <p className="font-bold text-[#101C36]">Operational Safeguards:</p>
              <ul className="list-disc pl-4 space-y-0.5 text-slate-600">
                <li>Historical parcel records, waybills, and manifests remain preserved.</li>
                <li>Assigned employees are safely reassigned to your primary terminal.</li>
                <li>A company retains at least one active branch terminal.</li>
              </ul>
            </div>

            {branchActionError && (
              <p className="text-xs text-rose-600 font-semibold">{branchActionError}</p>
            )}

            <div className="flex gap-2.5 pt-2 border-t border-[#DCE6FA]">
              <button
                type="button"
                onClick={() => {
                  if (!branchActionLoading) setBranchToDelete(null);
                }}
                disabled={branchActionLoading}
                className="flex-1 py-2.5 px-4 min-h-[42px] rounded-xl bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] font-bold text-xs transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDeleteBranch}
                disabled={branchActionLoading}
                className="flex-1 py-2.5 px-4 min-h-[42px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {branchActionLoading ? 'Deleting...' : 'Confirm & Delete'}
              </button>
            </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
