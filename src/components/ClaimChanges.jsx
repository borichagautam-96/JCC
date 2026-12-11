import React from 'react';
import { ArrowRight, MessageCircle, RefreshCw } from 'lucide-react';
import { formatDay } from '../utils/datetime';

// For an approver, in the review window and on the email approval page: the question and its answer as two
// bubbles, or "resubmitted" with why it had been rejected, then each changed value as old → new.
// Takes the result of claimRound(). Styles: styles/approvals.css.

const ClaimChanges = ({ round }) => {
    if (!round) return null;
    const answered = round.kind === 'answer';
    const { changes } = round;

    return (
        <section className="cx" aria-label={answered ? 'Answer to the question' : 'Resubmitted claim'}>
            <h3 className="cx-title">
                {answered ? <MessageCircle size={16} aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}
                {answered ? 'The question was answered' : `Resubmitted by ${round.by}`}
                {!answered && <span className="cx-when">{formatDay(round.at)}</span>}
            </h3>

            {answered && (
                <div className="cx-chat">
                    <div className="cx-bubble is-ask">
                        <span className="cx-who">{round.askedBy} asked{round.askedAt ? ` · ${formatDay(round.askedAt)}` : ''}</span>
                        <p>{round.question}</p>
                    </div>
                    <div className="cx-bubble is-answer">
                        <span className="cx-who">{round.answeredBy} answered{round.answeredAt ? ` · ${formatDay(round.answeredAt)}` : ''}</span>
                        {round.answer ? <p>{round.answer}</p> : <p className="cx-none">Sent back without a note.</p>}
                    </div>
                </div>
            )}

            {round.rejected && (
                <div className="cx-chat">
                    <div className="cx-bubble is-rejected">
                        <span className="cx-who">Rejected at {round.rejected.level === 2 ? 'final' : 'manager'} approval{round.rejected.at ? ` · ${formatDay(round.rejected.at)}` : ''}</span>
                        {round.rejected.note ? <p>{round.rejected.note}</p> : <p className="cx-none">No reason was given.</p>}
                    </div>
                </div>
            )}

            {changes?.length > 0 && (
                <ul className="cx-list">
                    {changes.map((c, i) => (
                        <li key={c.label} style={{ '--i': i }}>
                            <span className="cx-label">{c.label}</span>
                            <span className="cx-values">
                                <del><span className="dx-sr-only">was </span>{c.from}</del>
                                <ArrowRight size={14} aria-hidden="true" />
                                <ins><span className="dx-sr-only">now </span>{c.to}</ins>
                            </span>
                        </li>
                    ))}
                </ul>
            )}
            {changes?.length === 0 && <p className="cx-none">No details were changed.</p>}
        </section>
    );
};

export default ClaimChanges;
