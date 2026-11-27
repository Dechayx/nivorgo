import React, { useEffect, useState } from 'react';
import axios from 'axios';

const apiBase = import.meta.env.VITE_API_BASE_URL || 'https://dtfjorefkpeivdfsfvod.supabase.co/functions/v1/api';

const defaultPolicyData = {
    title: 'Return Policy',
    subtitle: "We stand behind the quality of every bottle. Here's how we make it right.",
    policies: [
        {
            number: 'Policy 01',
            icon: '📦',
            title: 'Seven-Day Return Window',
            text: 'Unopened products can be returned within seven days of delivery for a full refund.',
        },
        {
            number: 'Policy 02',
            icon: '🌿',
            title: 'Original Packaging & Hygiene Standards',
            text: 'To ensure hygiene and safety, items must be in their original packaging with seals intact; we unfortunately cannot accept used or opened products.',
        },
        {
            number: 'Policy 03',
            icon: '🔔',
            title: 'Damaged or Defective Orders',
            text: 'If your order arrives damaged or defective, please notify us within twenty-four hours with supporting details.',
        },
    ],
    support: {
        email: 'nivorgo@gmail.com',
        phone: '+91 98332 89760',
    },
};

const ReturnPolicy = () => {
    const [policyData, setPolicyData] = useState(defaultPolicyData);

    useEffect(() => {
        window.scrollTo(0, 0);
        axios
            .get(`${apiBase}/return-policy`)
            .then((res) => {
                if (res.data && Array.isArray(res.data.policies)) {
                    setPolicyData(res.data);
                }
            })
            .catch((err) => {
                console.warn('Using default return policy data:', err.message);
            });
    }, []);

    return (
        <div style={{ backgroundColor: '#F9F7F2', minHeight: '100vh', paddingTop: '90px' }}>
            {/* Header Strip */}
            <section
                className="py-5 text-center"
                style={{ background: 'linear-gradient(135deg, #4A5D45 0%, #6B7F65 100%)', color: '#F9F7F2' }}
            >
                <div className="container py-3">
                    <span
                        className="d-inline-block text-uppercase small mb-3"
                        style={{
                            letterSpacing: '3px',
                            color: '#C8B8A2',
                            border: '1px solid rgba(200, 184, 162, 0.4)',
                            padding: '5px 16px',
                            borderRadius: '20px',
                            fontSize: '0.72rem',
                        }}
                    >
                        Customer Care
                    </span>
                    <h1 className="font-serif mb-2" style={{ fontSize: 'clamp(2rem, 5vw, 3.2rem)', color: '#F9F7F2' }}>
                        {policyData.title}
                    </h1>
                    <p className="mx-auto mb-0" style={{ color: 'rgba(249, 247, 242, 0.8)', maxWidth: '520px' }}>
                        {policyData.subtitle}
                    </p>
                </div>
            </section>

            {/* Policy Cards */}
            <section className="py-5">
                <div className="container" style={{ maxWidth: '820px' }}>
                    {policyData.policies.map((item, idx) => (
                        <div
                            key={idx}
                            className="bg-white p-4 p-md-5 mb-4 shadow-sm d-flex flex-column flex-sm-row gap-3 align-items-start"
                            style={{ borderLeft: '4px solid #4A5D45', borderRadius: '2px' }}
                        >
                            <div style={{ fontSize: '1.8rem', lineHeight: 1 }}>{item.icon}</div>
                            <div>
                                <div
                                    className="text-uppercase fw-medium mb-1"
                                    style={{ fontSize: '0.7rem', letterSpacing: '2.5px', color: '#B4846C' }}
                                >
                                    {item.number}
                                </div>
                                <h2 className="font-serif h4 mb-2" style={{ color: '#4A5D45' }}>
                                    {item.title}
                                </h2>
                                <p className="text-muted mb-0" style={{ lineHeight: 1.8 }}>
                                    {item.text}
                                </p>
                            </div>
                        </div>
                    ))}

                    <div
                        className="p-4 mt-4"
                        style={{
                            background: 'rgba(74, 93, 69, 0.06)',
                            border: '1px solid rgba(74, 93, 69, 0.18)',
                            borderRadius: '2px',
                            color: '#4A5D45',
                        }}
                    >
                        <strong>Need help?</strong> Reach our customer care team at{' '}
                        <a href={`mailto:${policyData.support.email}`} style={{ color: '#4A5D45', fontWeight: 600 }}>
                            {policyData.support.email}
                        </a>{' '}
                        or call <strong>{policyData.support.phone}</strong>. We typically respond within one business day.
                    </div>
                </div>
            </section>
        </div>
    );
};

export default ReturnPolicy;
