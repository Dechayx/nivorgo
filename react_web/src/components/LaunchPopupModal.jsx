import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

const LaunchPopupModal = () => {
  const [isOpen, setIsOpen] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    // Show after 1 second of loading
    const timer = setTimeout(() => {
      const hasDismissed = sessionStorage.getItem('nivorgo_launch_dismissed');
      if (!hasDismissed) {
        setIsOpen(true);
      }
    }, 1000);

    return () => clearTimeout(timer);
  }, []);

  const handleClose = () => {
    setIsOpen(false);
    sessionStorage.setItem('nivorgo_launch_dismissed', 'true');
  };

  const handleExplore = () => {
    setIsOpen(false);
    sessionStorage.setItem('nivorgo_launch_dismissed', 'true');
    navigate('/products?tab=powders');
  };

  if (!isOpen) {
    return (
      /* Floating chip so user can always re-open the launch pop-up */
      <button
        onClick={() => setIsOpen(true)}
        className="launch-reopen-trigger d-flex align-items-center gap-2 shadow-lg"
        title="Explore New Launch Powders"
      >
        <span className="launch-pulse-dot"></span>
        <span className="fw-bold" style={{ fontSize: '0.78rem', letterSpacing: '0.5px' }}>
          ✨ NEW: PURE BOTANICAL POWDERS
        </span>
      </button>
    );
  }

  return (
    <div className="launch-modal-backdrop" onClick={handleClose}>
      <div 
        className="launch-modal-card shadow-2xl" 
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close Button */}
        <button 
          className="launch-modal-close" 
          onClick={handleClose}
          aria-label="Close"
        >
          ✕
        </button>

        <div className="row g-0 align-items-stretch h-100">
          {/* Left Column: Product Visual */}
          <div className="col-md-5 d-none d-md-block launch-modal-img-col">
            <div className="launch-modal-img-wrapper h-100 position-relative">
              <img 
                src="/assets/amla_powder.jpg" 
                alt="Nivorgo Pure Herbal Powders" 
                className="launch-modal-img" 
              />
              <div className="launch-modal-img-tag">
                100% PURE & RAW
              </div>
            </div>
          </div>

          {/* Right Column: Copy & Action */}
          <div className="col-md-7 d-flex flex-column justify-content-center p-4 p-lg-5 launch-modal-content-col">
            <div className="launch-modal-brand-tag mb-2">
              ✨ NEW ARRIVAL AT NIVORGO
            </div>

            <h3 className="launch-modal-title font-serif mb-2">
              We brought something pure & new.
            </h3>

            <p className="launch-modal-sub text-muted mb-4">
              Introducing <strong>100% Pure Botanical Powders</strong>. Micro-sifted raw herbs crafted for your daily DIY hair masks, natural colors, and sacred scalp rituals.
            </p>

            {/* Checklist */}
            <div className="launch-modal-checklist mb-4">
              <div className="d-flex align-items-center gap-2 mb-2">
                <span className="launch-check-icon">✓</span>
                <span className="small text-dark fw-medium">100% Single-Ingredient Micro-Sifted Herbs</span>
              </div>
              <div className="d-flex align-items-center gap-2 mb-2">
                <span className="launch-check-icon">✓</span>
                <span className="small text-dark fw-medium">Zero Chemicals, Fillers, or Preservatives</span>
              </div>
              <div className="d-flex align-items-center gap-2">
                <span className="launch-check-icon">✓</span>
                <span className="small text-dark fw-medium">Introductory Launch Offer: <strong>Up to 50% OFF</strong></span>
              </div>
            </div>

            <div className="launch-modal-pricing-note mb-4">
              Starting from only <strong className="text-success fs-5">₹179</strong> <span className="text-muted text-decoration-line-through small">₹299</span>
            </div>

            {/* Action Buttons */}
            <button 
              className="btn btn-dark w-100 py-3 launch-modal-cta-btn mb-3"
              onClick={handleExplore}
            >
              EXPLORE NEW COLLECTION →
            </button>

            <button 
              className="btn btn-link text-muted p-0 text-decoration-none small text-center"
              onClick={handleClose}
            >
              No thanks, I'll explore later
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LaunchPopupModal;
