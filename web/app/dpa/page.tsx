import type { Metadata } from "next";
import { CONTACT_EMAIL, LegalPage, List, S } from "@/components/Legal";

export const metadata: Metadata = { title: "Data processing agreement" };

export default function Dpa() {
  return (
    <LegalPage title="Data processing agreement" intro="This agreement is part of the JUZA terms of service. It applies when Creatives Software processes personal data for your business, as required by section 42 of the Kenya Data Protection Act, 2019.">
      <S title="1. Roles">
        <p>Your business is the <strong>data controller</strong>. Creatives Software is the <strong>data processor</strong>. We process personal data only to provide JUZA to you and only on your documented instructions, which are these terms, your settings in JUZA, and any written instructions you send us.</p>
      </S>
      <S title="2. The processing">
        <List items={[
          "Purpose: replying to your customers on WhatsApp, passing chats to your staff, showing chats in your dashboard, and the features of your plan.",
          "People concerned: your customers and prospects who message your WhatsApp number, and your staff.",
          "Data: phone numbers, names, messages, files and voice notes customers send, answers to your questions, handover records, and staff names and numbers.",
          "Duration: while your subscription is active, plus the deletion period below.",
        ]} />
      </S>
      <S title="3. Your responsibilities">
        <List items={[
          "Have a lawful basis to process your customers' data, and tell them how you use it. JUZA sends each new customer the privacy notice you set in Bot replies; keep it accurate.",
          "Don't instruct us to process data unlawfully, or collect sensitive data through the bot without a lawful basis.",
          "Respect customers who send STOP. JUZA stops replying to them automatically.",
          "Register with the Office of the Data Protection Commissioner if the law requires your business to.",
        ]} />
      </S>
      <S title="4. Our commitments">
        <List items={[
          "Confidentiality: only people who need access to run the service can see your data, and they are bound to keep it confidential.",
          "Security: encryption in transit, separation of each business's data at the database level, encrypted storage of secrets, access controls and activity logs.",
          "Sub-processors: we use the providers listed below. We'll tell you at least 14 days before adding or replacing one, and you may object by cancelling.",
          "Transfers: where data is processed outside Kenya, we use providers with appropriate safeguards, as the Act requires.",
          "Requests from customers: we'll help you answer requests to access, correct or delete data within your deadlines.",
          "Breaches: we'll tell you without undue delay, and within 48 hours of becoming aware of a breach affecting your data, so you can notify the Data Commissioner within the 72 hours the Act allows.",
          "Records and audits: we keep records of our processing and will give you the information you reasonably need to show compliance.",
        ]} />
      </S>
      <S title="5. Sub-processors">
        <List items={[
          "Supabase Inc.: database, storage and server functions (Frankfurt, Germany).",
          "Vercel Inc.: website and dashboard hosting.",
          "Reawap: WhatsApp messaging connection.",
          "Paystack: payments (your billing data only).",
          "Groq Inc.: AI suggestions and AI-assisted replies, only when you use those features.",
        ]} />
      </S>
      <S title="6. End of service">
        <p>When your subscription ends, we keep your data for 90 days so you can come back or ask for an export, then delete it. You can ask for earlier deletion. Invoices and payment records are kept for 7 years for tax purposes.</p>
      </S>
      <S title="7. Contact">
        <p>Data protection questions and requests: <a className="text-brand" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.</p>
      </S>
    </LegalPage>
  );
}
