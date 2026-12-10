import { proofTypes } from "@/lib/workflow";
import { UploadChallenge } from "./upload-challenge";

export function PaymentFields({ amountPaise }: { amountPaise: number }) {
  return <>
    <label className="field">UTR / transaction reference<input name="reference" required pattern={"[A-Za-z0-9\\-]{6,40}"} maxLength={40} /></label>
    <div className="field-grid">
      <label className="field">Transaction date and time (IST)<input name="paidAt" type="datetime-local" required /></label>
      <label className="field">Amount paid (INR)<input name="amount" type="number" required min="0.01" max="21474836.47" step="0.01" defaultValue={(amountPaise / 100).toFixed(2)} /></label>
    </div>
    <label className="field">Sender bank name (optional)<input name="bankName" maxLength={120} /></label>
    <label className="field upload">Payment screenshot <small>PNG, JPEG or WebP, up to 5 MB</small>
      <input name="screenshot" type="file" accept={proofTypes.join(",")} required />
    </label>
    <UploadChallenge />
  </>;
}
