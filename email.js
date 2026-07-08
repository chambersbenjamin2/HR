const nodemailer = require('nodemailer');

let transporter = null;

function getTransporter() {
  if (transporter) return transporter;
  if (!process.env.SMTP_HOST) return null;

  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      : undefined,
  });
  return transporter;
}

async function sendMail({ to, subject, text, html }) {
  const t = getTransporter();
  if (!t) {
    console.log(`[email disabled - no SMTP_HOST configured] Would send to ${to}: ${subject}`);
    return;
  }
  try {
    await t.sendMail({
      from: process.env.SMTP_FROM || 'HR Holidays <hr@example.com>',
      to,
      subject,
      text,
      html: html || `<p>${text}</p>`,
    });
  } catch (err) {
    console.error('Failed to send email:', err.message);
  }
}

function notifyManagerNewRequest(manager, employee, request, leaveTypeName) {
  if (!manager) return;
  return sendMail({
    to: manager.email,
    subject: `Leave request from ${employee.name}`,
    text: `${employee.name} requested ${leaveTypeName} leave from ${request.start_date} to ${request.end_date} (${request.days_requested} day(s)).\n\nReason: ${request.reason || '(none given)'}\n\nLog in to review and approve/reject this request.`,
  });
}

function notifyEmployeeDecision(employee, request, leaveTypeName, decision, comment) {
  return sendMail({
    to: employee.email,
    subject: `Your ${leaveTypeName} leave request was ${decision}`,
    text: `Your request for ${request.start_date} to ${request.end_date} (${request.days_requested} day(s)) was ${decision}.${
      comment ? `\n\nManager comment: ${comment}` : ''
    }`,
  });
}

module.exports = { sendMail, notifyManagerNewRequest, notifyEmployeeDecision };
