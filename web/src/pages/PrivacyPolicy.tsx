import { Link } from 'react-router-dom';
import { Shield, Mail, Database, MapPin, Clock, UserCheck, FileText, AlertTriangle } from 'lucide-react';

const LAST_UPDATED = 'December 5, 2026';

const sections = [
  {
    icon: Shield,
    title: '1. Who we are',
    body: [
      'WorkTracker is an employee work management application used by your organization to manage attendance, tasks, work plans, leaves, documents, and related workforce operations.',
      'For the purposes of applicable data protection law, including India\'s Digital Personal Data Protection Act, 2023 (DPDP Act), your organization is the Data Fiduciary. This policy explains how personal data is handled in this application.',
      'Organization/contact details for privacy requests: [Add organization legal name, registered address, and privacy contact email].',
    ],
  },
  {
    icon: Database,
    title: '2. Personal data we process',
    body: [
      'Account and profile data: name, employee ID, email address, phone number, role/department/team, date of birth, gender, address, and profile photo (if provided).',
      'Work and attendance data: check-in/check-out times, work hours, pauses, attendance location (when enabled and captured), work plans/reports, tasks, comments, leave requests, holidays, and document requests.',
      'Uploaded content: files and documents you or authorized administrators upload through the app.',
      'Technical and security data: login/session records, device/browser information, IP address, audit/activity logs, and security events needed to protect the service.',
    ],
  },
  {
    icon: UserCheck,
    title: '3. Why we process data',
    body: [
      'To provide and operate the WorkTracker service (authentication, attendance, task/project management, leave/document workflows, notifications, and reports).',
      'To maintain security, prevent misuse, troubleshoot issues, and keep audit records.',
      'To comply with legal, regulatory, HR, payroll, and employment obligations as applicable to your organization.',
      'To communicate service-related information such as password resets, approvals, and important account notices.',
    ],
  },
  {
    icon: MapPin,
    title: '4. Location and optional data',
    body: [
      'Location data is used for attendance verification only when location capture is enabled for your account and you use attendance features that request it.',
      'You can control device/browser location permission. Organization administrators may also control location/photo settings according to company policy.',
      'Providing optional information (such as profile photo) is your choice, unless your organization requires specific records for employment or compliance purposes.',
    ],
  },
  {
    icon: FileText,
    title: '5. Sharing and processors',
    body: [
      'Data is available to authorized users in your organization based on role and access permissions (for example, Directors/HR/Managers as configured).',
      'We may use service providers to host and operate the application (for example, hosting, database, email delivery, file storage, backup). These providers should process data only under instructions and appropriate safeguards.',
      'Data may be disclosed when required by law, regulation, legal process, or to protect the rights, safety, and security of users and the organization.',
    ],
  },
  {
    icon: Clock,
    title: '6. Retention',
    body: [
      'Personal data is kept for as long as needed for employment/workforce management, legal compliance, dispute resolution, audits, and legitimate business purposes.',
      'Retention periods may differ by data type (attendance records, HR documents, logs, backups). [Add your organization\'s retention schedule here.]',
      'When data is no longer required, it will be deleted, anonymized, or archived securely, subject to legal and contractual obligations.',
    ],
  },
  {
    icon: Shield,
    title: '7. Security safeguards',
    body: [
      'We use reasonable technical and organizational measures such as access controls, authentication, role-based permissions, audit logging, and secure transport where configured.',
      'No system is completely secure. Please keep your credentials confidential and report suspected misuse immediately.',
    ],
  },
  {
    icon: UserCheck,
    title: '8. Your rights and choices',
    body: [
      'Subject to applicable law, you may request access to your personal data, correction/updating of inaccurate data, erasure where applicable, grievance redressal, and nomination as provided under the DPDP Act.',
      'To make a request, contact your organization\'s privacy/grievance contact below. Requests may be verified and handled in accordance with law and employment record-keeping requirements.',
    ],
  },
  {
    icon: Mail,
    title: '9. Grievance / contact',
    body: [
      'Grievance Officer / Privacy Contact: [Add name/role].',
      'Email: [Add privacy@yourcompany.com].',
      'Address: [Add company address].',
      'Response time: [Add response timeline as per your organization policy / applicable law].',
    ],
  },
  {
    icon: AlertTriangle,
    title: '10. Changes to this policy',
    body: [
      'We may update this policy from time to time. The "Last updated" date will show the latest version. Material changes should be communicated through the application or by your organization.',
    ],
  },
];

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="max-w-4xl mx-auto px-4 py-10 sm:py-14">
        <div className="mb-8">
          <Link to="/login" className="text-sm text-violet-400 hover:text-violet-300 transition">← Back to sign in</Link>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 sm:p-8 shadow-xl mb-6">
          <div className="flex items-start gap-4">
            <div className="h-12 w-12 rounded-2xl bg-violet-600/20 border border-violet-500/20 flex items-center justify-center flex-shrink-0">
              <Shield className="h-6 w-6 text-violet-400" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-violet-400 mb-2">WorkTracker</p>
              <h1 className="text-2xl sm:text-3xl font-bold text-white">Privacy Policy</h1>
              <p className="text-slate-400 mt-2 text-sm sm:text-base">
                This policy describes how personal data is handled in the WorkTracker application. It is intended to support transparency and responsible data handling, including India&apos;s DPDP Act, 2023.
              </p>
              <p className="text-xs text-slate-500 mt-4">Last updated: {LAST_UPDATED}</p>
            </div>
          </div>
        </div>

        <div className="bg-amber-500/10 border border-amber-500/20 text-amber-200/90 text-sm rounded-2xl px-5 py-4 mb-6">
          <strong className="text-amber-300">Note:</strong> This page is a practical policy template for the application. Your organization should review and finalize the bracketed details with legal counsel before relying on it as the official DPDP notice.
        </div>

        <div className="space-y-4">
          {sections.map((section) => {
            const Icon = section.icon;
            return (
              <section key={section.title} className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
                <div className="flex items-center gap-3 mb-4">
                  <div className="h-9 w-9 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center">
                    <Icon className="h-4 w-4 text-violet-400" />
                  </div>
                  <h2 className="text-lg font-semibold text-white">{section.title}</h2>
                </div>
                <div className="space-y-3">
                  {section.body.map((paragraph) => (
                    <p key={paragraph} className="text-sm text-slate-300 leading-6">{paragraph}</p>
                  ))}
                </div>
              </section>
            );
          })}
        </div>

        <div className="mt-8 text-center text-sm text-slate-500">
          <p>
            Questions? Contact your organization&apos;s privacy contact listed above.{' '}
            <Link to="/login" className="text-violet-400 hover:text-violet-300">Return to sign in</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
