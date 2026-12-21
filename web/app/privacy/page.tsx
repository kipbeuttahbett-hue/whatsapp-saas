import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_EMAIL, LegalPage, List, S } from "@/components/Legal";

export const metadata: Metadata = { title: "Privacy notice" };

export default function Privacy() {
  return (
    <LegalPage title="Privacy notice" intro="This notice explains how Creatives Software handles personal data for JUZA, under the Kenya Data Protection Act, 2019.">
      <S title="Two kinds of people, two roles">
        <List items={[
          <><strong>Business owners and staff who use JUZA.</strong> We decide how your account data is used, so we are the data controller for it.</>,
          <><strong>Customers who chat with a business on WhatsApp.</strong> The business decides how its customers' data is used, so the business is the data controller and we process the data for it. If you are a customer, contact the business first. We'll help it answer your request.</>,
        ]} />
      </S>
      <S title="What we collect">
        <List items={[
          "Account data: your name, email, phone number, business name, location and type, and your settings.",
          "Billing data: invoices, amounts, payment references and method. Card details are handled by Paystack. We only keep a card label (e.g. \"Visa ending 4081\") and an encrypted renewal code when you choose automatic renewal.",
          "Chat data (for businesses): customers' WhatsApp numbers and names, their messages and files, the bot's replies, and handovers to staff.",
          "Staff data: names and WhatsApp numbers the business adds.",
          "Technical data: logs of logins and actions, used for security and to fix problems.",
        ]} />
      </S>
      <S title="Why we use it, and our legal basis">
        <List items={[
          "To provide JUZA under our contract with the business: running the bot, handovers, the dashboard.",
          "To bill you and keep financial records, as the contract and tax law require.",
          "To keep the service secure and working, which is our legitimate interest.",
          "To send you service messages such as receipts, renewal reminders and alerts about your WhatsApp connection.",
        ]} />
        <p>We don't sell personal data and we don't use customers' chats for advertising.</p>
      </S>
      <S title="Who we share it with">
        <p>Only the providers we need to run JUZA, each bound to protect the data:</p>
        <List items={[
          "Supabase: database and servers, hosted in Frankfurt, Germany.",
          "Vercel: hosting of the website and dashboard.",
          "Reawap: the messaging provider that connects WhatsApp numbers.",
          "Paystack: payment processing.",
          "Groq: AI suggestions and AI-assisted replies, only when those features are used.",
        ]} />
        <p>Some of these providers process data outside Kenya. We only use providers with appropriate safeguards for personal data, as the Act requires. We may also share data when the law requires it.</p>
      </S>
      <S title="How long we keep it">
        <List items={[
          "Account data: while your account is open, then up to 90 days.",
          "Chats and customer data: while the business's subscription is active, then deleted within 90 days after it ends, unless the business asks for earlier deletion.",
          "Invoices and payment records: 7 years, for tax purposes.",
        ]} />
      </S>
      <S title="Your rights">
        <p>You can ask to see the data we hold about you, correct it, delete it, object to its use, or receive a copy in a common format. Contact <a className="text-brand" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>. We reply within 30 days. You can also complain to the Office of the Data Protection Commissioner (odpc.go.ke).</p>
      </S>
      <S title="Security">
        <p>Data is encrypted in transit. Each business's data is kept separate at the database level. Secrets such as payment and API keys are stored encrypted. Access is limited to people who need it to run the service.</p>
      </S>
      <S title="Children">
        <p>JUZA is for businesses and is not meant for children under 18.</p>
      </S>
      <S title="Changes">
        <p>We'll post any changes here and tell account holders about important ones. See also our <Link className="text-brand" href="/terms">terms</Link> and <Link className="text-brand" href="/dpa">data processing agreement</Link>.</p>
      </S>
    </LegalPage>
  );
}
