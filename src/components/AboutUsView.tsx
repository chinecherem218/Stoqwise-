import React, { useEffect } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Footer } from './Footer';

interface AboutUsViewProps {
  onBack?: () => void;
}

const ABOUT_JSON_LD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'AboutPage',
      '@id': 'https://stoqwise.com.ng/about#webpage',
      url: 'https://stoqwise.com.ng/about',
      name: 'About STOQWISE – Modernizing Parcel Management Through Technology',
      description:
        'Learn about STOQWISE, the Nigerian logistics technology platform founded by Okoro Chinecherem Wisdom to modernize parcel management, digital storekeeping, and consignment recordkeeping for transport companies.',
      isPartOf: {
        '@id': 'https://stoqwise.com.ng/#website',
      },
      mainEntity: {
        '@id': 'https://stoqwise.com.ng/#organization',
      },
      inLanguage: 'en-NG',
    },
    {
      '@type': 'Organization',
      '@id': 'https://stoqwise.com.ng/#organization',
      name: 'STOQWISE',
      alternateName: 'STOQWISE Transport Network',
      url: 'https://stoqwise.com.ng/',
      logo: 'https://stoqwise.com.ng/pwa-512x512.png',
      slogan: 'Simplifying Parcel Management. Connecting Transport Operations.',
      description:
        'STOQWISE is a Nigerian logistics technology platform designed to simplify parcel management, digital storekeeping, and consignment record management for transport companies, logistics operators, and transportation networks.',
      founder: {
        '@type': 'Person',
        name: 'Okoro Chinecherem Wisdom',
        jobTitle: 'Founder',
        nationality: 'Nigerian',
        worksFor: {
          '@id': 'https://stoqwise.com.ng/#organization',
        },
      },
      foundingLocation: {
        '@type': 'Country',
        name: 'Nigeria',
      },
      areaServed: {
        '@type': 'Country',
        name: 'Nigeria',
      },
      industry: 'Logistics Technology',
      knowsAbout: [
        'Parcel Management Software',
        'Digital Storekeeping',
        'Waybill Management',
        'Transport Company Operations',
        'Consignment Record Management',
        'World Search Waybill Identification',
        'Customer Parcel Arrival Notifications',
      ],
      contactPoint: [
        {
          '@type': 'ContactPoint',
          contactType: 'customer support',
          email: 'stoqwise@gmail.com',
        },
        {
          '@type': 'ContactPoint',
          contactType: 'general enquiries',
          email: 'stoqgroups@gmail.com',
        },
      ],
    },
    {
      '@type': 'SoftwareApplication',
      name: 'STOQWISE',
      url: 'https://stoqwise.com.ng/',
      applicationCategory: 'BusinessApplication',
      applicationSubCategory: 'Parcel Management and Digital Storekeeping Software',
      operatingSystem: 'All Web Browsers, Mobile, Tablet, Desktop',
      countryOfOrigin: 'Nigeria',
      description:
        'Centralized digital parcel registration, waybill identification, storage location management, World Search retrieval, collection records, and customer portal for transport companies.',
      creator: {
        '@type': 'Person',
        name: 'Okoro Chinecherem Wisdom',
      },
      publisher: {
        '@id': 'https://stoqwise.com.ng/#organization',
      },
    },
  ],
};

const WORKFLOW_STEPS = [
  {
    code: 'A',
    title: 'Parcel Registration',
    paragraphs: [
      'When a parcel arrives at a transport location, the storekeeper can register its information digitally.',
      'The registration process captures relevant information such as:',
    ],
    bullets: [
      'Sender information.',
      'Receiver information.',
      'Parcel description.',
      'Destination information.',
      'Motor or vehicle identification.',
      'Storage location.',
      'Supporting parcel photographs where required.',
    ],
    closing: 'The system is designed to minimize unnecessary data entry and make registration straightforward.',
  },
  {
    code: 'B',
    title: 'Digital Waybill Identification',
    paragraphs: [
      'Each registered parcel receives a unique waybill identification code.',
      "This code provides an identifiable reference for retrieving the parcel's digital record.",
      'STOQWISE also supports the recognition of existing legacy waybill references, helping businesses transition from traditional documentation without unnecessarily abandoning their established identification practices.',
    ],
  },
  {
    code: 'C',
    title: 'Parcel Storage Management',
    paragraphs: [
      'STOQWISE allows storekeepers to organize parcel records according to their storage locations.',
      'This helps operators identify where consignments are kept and makes retrieving parcel information more convenient.',
      'The objective is to reduce confusion, unnecessary searching and misplaced operational records.',
    ],
  },
  {
    code: 'D',
    title: 'World Search',
    paragraphs: [
      "World Search allows users to search for parcels using their complete waybill code across STOQWISE's participating network, rather than being restricted to searching within one particular branch.",
      'Customers and authorized users should always enter the complete waybill code for accurate results.',
      'This makes parcel record verification more straightforward and helps prevent confusion across participating locations and transport operations.',
    ],
  },
  {
    code: 'E',
    title: 'Parcel Collection and Dispatch',
    paragraphs: [
      'STOQWISE helps businesses maintain digital records of parcels that have been collected or dispatched.',
      'Storekeepers can use these records to understand which parcels remain in storage and which have already left the facility.',
    ],
  },
  {
    code: 'F',
    title: 'Customer Communication',
    paragraphs: [
      'STOQWISE supports customer communication when parcels arrive.',
      'Businesses can use available notification functionality to inform recipients that their consignments are ready for collection.',
      'The platform is designed to reduce unnecessary communication delays and improve the customer collection experience.',
    ],
  },
];

const KEY_FEATURES = [
  {
    title: 'Digital Parcel Registration',
    description:
      'Register incoming consignments through a structured digital form instead of depending entirely on handwritten records.',
  },
  {
    title: 'Waybill Management',
    description:
      'Generate and manage unique parcel identification references for easier record retrieval.',
  },
  {
    title: 'Assisted Waybill Scanning',
    description:
      'Where enabled and supported by an internet connection, assisted scanning technology can help extract relevant information from waybill documents, reducing repetitive manual entry.',
  },
  {
    title: 'World Search',
    description:
      "Search for parcels using their complete waybill code across STOQWISE's participating network rather than being restricted to one particular branch. Enter the complete waybill code for accurate results.",
  },
  {
    title: 'Storage Location Management',
    description:
      'Record where parcels are stored to make internal organization and retrieval easier.',
  },
  {
    title: 'Parcel Photography',
    description:
      'Attach photographs to parcel records to provide additional visual identification and documentation.',
  },
  {
    title: 'Branch and Department Management',
    description:
      'Organize operations around company structures, branches and departments.',
  },
  {
    title: 'Customer Registration Portal',
    description:
      "Customers can register their sender, receiver, and parcel details themselves before visiting the transport company's location—reducing manual entry for storekeepers, cutting queues and waiting times, and making registration more convenient. Submitting information through the portal does not automatically mean a parcel has been physically received or accepted; transport company staff must still handle the physical parcel and complete confirmation.",
  },
  {
    title: 'Arrival Notifications',
    description:
      'Support communication with recipients when their parcels become available for collection, using configured notification channels.',
  },
  {
    title: 'Digital Collection Records',
    description:
      'Maintain records of parcels collected and parcels remaining in storage.',
  },
  {
    title: 'Mobile-Friendly Experience',
    description:
      'STOQWISE is designed to support convenient access through compatible mobile devices and computers.',
  },
  {
    title: 'Simplified User Experience',
    description:
      'The platform prioritizes straightforward navigation, reduced data entry and practical workflows for storekeepers and transport personnel.',
  },
];

const TECHNOLOGY_PRINCIPLES = [
  {
    label: 'Operational simplicity',
    text: 'We prioritize workflows that storekeepers can understand and use without extensive technical training.',
  },
  {
    label: 'Digital transformation',
    text: 'We replace fragmented paper-based parcel documentation with structured digital records.',
  },
  {
    label: 'Accessibility',
    text: 'We aim to make parcel management technology accessible to businesses operating in different transportation environments.',
  },
  {
    label: 'Efficiency',
    text: 'We focus on reducing repetitive administrative work and making parcel information easier to retrieve.',
  },
  {
    label: 'Scalability',
    text: 'Our platform is designed around company-based operations, with support for different branches and departments.',
  },
  {
    label: 'Continuous improvement',
    text: 'We continue to improve the platform based on operational requirements, user experiences and technological developments.',
  },
];

const AUDIENCES = [
  'Intercity transport companies.',
  'Regional transportation businesses.',
  'Logistics operators.',
  'Transport terminal operators.',
  'Parcel reception and collection centres.',
  'Storekeepers and parcel management personnel.',
  'Businesses operating multiple transportation branches.',
];

const COMPANY_FACTS = [
  { term: 'Brand Name', value: 'STOQWISE' },
  { term: 'Founder', value: 'Okoro Chinecherem Wisdom' },
  { term: 'Country of Origin', value: 'Nigeria' },
  { term: 'Industry', value: 'Logistics Technology' },
  { term: 'Sector', value: 'Transportation and Parcel Management' },
  { term: 'Product Category', value: 'Parcel Management and Digital Storekeeping Software' },
  { term: 'Official Website', value: 'https://stoqwise.com.ng', href: 'https://stoqwise.com.ng' },
  { term: 'Official Brand', value: 'STOQWISE' },
];

export const AboutUsView: React.FC<AboutUsViewProps> = ({ onBack }) => {
  useEffect(() => {
    const prevTitle = document.title;
    const aboutTitle = 'About STOQWISE – Modernizing Parcel Management';
    const aboutDesc =
      'STOQWISE is a Nigerian logistics technology platform founded by Okoro Chinecherem Wisdom to simplify parcel management, digital storekeeping, and waybill records.';
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://stoqwise.com.ng';
    const canonicalUrl = 'https://stoqwise.com.ng/about';

    document.title = aboutTitle;

    const setMeta = (selector: string, attr: string, value: string): (() => void) => {
      const el = document.querySelector(selector);
      const prev = el?.getAttribute(attr) ?? null;
      if (el) el.setAttribute(attr, value);
      return () => {
        if (el && prev !== null) el.setAttribute(attr, prev);
      };
    };

    const restores = [
      setMeta('link[rel="canonical"]', 'href', origin.includes('stoqwise.com.ng') ? canonicalUrl : `${origin}/about`),
      setMeta('meta[name="description"]', 'content', aboutDesc),
      setMeta('meta[property="og:title"]', 'content', aboutTitle),
      setMeta('meta[property="og:description"]', 'content', aboutDesc),
      setMeta('meta[property="og:url"]', 'content', canonicalUrl),
      setMeta('meta[name="twitter:title"]', 'content', aboutTitle),
      setMeta('meta[name="twitter:description"]', 'content', aboutDesc),
    ];

    const scriptId = 'stoqwise-about-jsonld';
    let scriptEl = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (!scriptEl) {
      scriptEl = document.createElement('script');
      scriptEl.id = scriptId;
      scriptEl.type = 'application/ld+json';
      document.head.appendChild(scriptEl);
    }
    scriptEl.textContent = JSON.stringify(ABOUT_JSON_LD);

    return () => {
      document.title = prevTitle;
      for (const restore of restores) restore();
      document.getElementById(scriptId)?.remove();
    };
  }, []);

  return (
    <div className="min-h-screen bg-[#F5F8FF] text-[#101C36] flex flex-col">
      {/* Three-zone Top Navigation Bar */}
      <header className="bg-white/95 backdrop-blur-sm border-b border-[#DCE6FA] sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="/"
            className="font-bold text-lg tracking-tight text-[#101C36] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2457D6] rounded"
          >
            STOQWISE
          </a>

          <nav aria-label="About page sections" className="hidden md:flex items-center gap-6 text-sm font-medium text-[#475569]">
            <a href="#origins" className="hover:text-[#101C36] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">
              Origins
            </a>
            <a href="#how-it-works" className="hover:text-[#101C36] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">
              How It Works
            </a>
            <a href="#features" className="hover:text-[#101C36] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">
              Features
            </a>
            <a href="#founder" className="hover:text-[#101C36] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">
              Founder
            </a>
          </nav>

          <div className="shrink-0">
            {onBack ? (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#101C36] hover:bg-[#1B2F5A] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2457D6]"
              >
                <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                <span>Back to Home</span>
              </button>
            ) : (
              <a
                href="/"
                className="inline-flex items-center px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#101C36] hover:bg-[#1B2F5A] rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2457D6]"
              >
                Go to STOQWISE
              </a>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Band */}
        <section className="bg-stoq-navy-mesh text-white border-b border-white/10">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20">
            <p className="text-xs font-medium text-[#C5D6F5] tracking-wide mb-4">
              About STOQWISE · Nigeria · Logistics Technology
            </p>
            <h1 className="text-[clamp(2rem,4vw,3.25rem)] font-bold leading-[1.1] tracking-tight text-white max-w-3xl [text-wrap:balance]">
              Modernizing Parcel Management Through Technology
            </h1>
            <div className="mt-6 space-y-4 text-[15px] sm:text-base text-[#DBE6FB] leading-relaxed max-w-3xl">
              <p>
                STOQWISE is a Nigerian logistics technology platform designed to simplify parcel management, digital storekeeping and consignment record management for transport companies, logistics operators and transportation networks.
              </p>
              <p>
                We are building a more organized approach to how parcels are received, registered, stored, tracked through internal records and released to their intended recipients.
              </p>
              <p>
                STOQWISE addresses the everyday operational challenges associated with traditional paper-based waybills, handwritten registers, manual record searches and disconnected communication between transport operators, storekeepers and customers.
              </p>
              <p className="font-semibold text-white">
                Our philosophy is straightforward: parcel management should be fast, organized, accessible and easy to operate.
              </p>
            </div>
          </div>
        </section>

        {/* Main Editorial Article */}
        <article className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 space-y-14 sm:space-y-20">
          {/* 1. Our Origins */}
          <section id="origins" className="grid grid-cols-1 md:grid-cols-12 gap-6 md:gap-10 pb-12 border-b border-[#DCE6FA]">
            <div className="md:col-span-4">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-[#101C36]">
                1. Our Origins
              </h2>
            </div>
            <div className="md:col-span-8 space-y-4 text-[15px] leading-[1.7] text-[#2A3B5C] max-w-[70ch]">
              <p>
                STOQWISE was founded by <strong className="text-[#101C36]">Okoro Chinecherem Wisdom</strong> in Nigeria.
              </p>
              <p>
                The idea emerged from recognizing the operational difficulties experienced by transport businesses that manage large numbers of parcels using traditional documentation and manual recordkeeping.
              </p>
              <p>
                In many transportation environments, storekeepers must manually write parcel information, search through registers to locate previous entries, organize consignments by destination and communicate parcel arrivals to customers.
              </p>
              <p>
                These processes can become increasingly difficult as parcel volumes grow.
              </p>
              <p>
                STOQWISE was conceived to address these challenges through practical software that brings parcel registration, digital documentation, record retrieval and storekeeping operations into one accessible platform.
              </p>
              <p>
                Our development philosophy focuses on understanding the actual working environment of transport operators rather than introducing unnecessary technological complexity.
              </p>
            </div>
          </section>

          {/* 2. What STOQWISE Does */}
          <section className="grid grid-cols-1 md:grid-cols-12 gap-6 md:gap-10 pb-12 border-b border-[#DCE6FA]">
            <div className="md:col-span-4">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-[#101C36]">
                2. What STOQWISE Does
              </h2>
            </div>
            <div className="md:col-span-8 space-y-4 text-[15px] leading-[1.7] text-[#2A3B5C] max-w-[70ch]">
              <p>
                STOQWISE provides a centralized digital environment for managing parcel reception and storekeeping operations.
              </p>
              <p>
                The platform helps transport companies organize their parcel records from registration through storage and eventual collection or dispatch.
              </p>
              <p>
                Instead of depending entirely on handwritten registers, operators can maintain searchable digital records of their consignments.
              </p>
              <p>
                STOQWISE is designed to support individual transport businesses, multiple branches and logistics operations that require better coordination of parcel information.
              </p>
            </div>
          </section>

          {/* 3. How STOQWISE Works */}
          <section id="how-it-works" className="pb-12 border-b border-[#DCE6FA] space-y-8">
            <div className="max-w-2xl">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-[#101C36]">
                3. How STOQWISE Works
              </h2>
              <p className="mt-2 text-[15px] text-[#475569] leading-relaxed">
                Our platform follows a practical operational workflow.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-8">
              {WORKFLOW_STEPS.map((step) => (
                <div
                  key={step.code}
                  className="bg-white border border-[#DCE6FA] rounded-xl p-6 space-y-3"
                >
                  <p className="text-xs font-semibold text-[#2457D6] tabular-nums">
                    Step {step.code}
                  </p>
                  <h3 className="text-lg font-bold text-[#101C36] tracking-tight">
                    {step.title}
                  </h3>
                  <div className="space-y-2.5 text-[15px] leading-[1.65] text-[#2A3B5C]">
                    {step.paragraphs.map((p) => (
                      <p key={p}>{p}</p>
                    ))}
                    {step.bullets && (
                      <ul className="list-disc pl-5 space-y-1 text-[#2A3B5C]">
                        {step.bullets.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    )}
                    {step.closing && <p>{step.closing}</p>}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* 4. Key Features */}
          <section id="features" className="pb-12 border-b border-[#DCE6FA] space-y-8">
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-[#101C36]">
              4. Key Features
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-6">
              {KEY_FEATURES.map((feature, index) => (
                <div
                  key={feature.title}
                  className="pt-4 border-t border-[#DCE6FA] space-y-2"
                >
                  <p className="text-xs text-[#64748B] font-mono tabular-nums">
                    {String(index + 1).padStart(2, '0')}
                  </p>
                  <h3 className="text-base font-bold text-[#101C36]">
                    {feature.title}
                  </h3>
                  <p className="text-sm leading-[1.65] text-[#475569]">
                    {feature.description}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* 5. Our Technology and Development Approach */}
          <section className="grid grid-cols-1 md:grid-cols-12 gap-6 md:gap-10 pb-12 border-b border-[#DCE6FA]">
            <div className="md:col-span-4 space-y-2">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-[#101C36]">
                5. Our Technology and Development Approach
              </h2>
              <p className="text-sm text-[#475569] leading-relaxed">
                STOQWISE is developed around the practical requirements of modern transportation businesses.
              </p>
            </div>
            <div className="md:col-span-8 space-y-4">
              <p className="text-[15px] text-[#2A3B5C] font-semibold">
                Our approach emphasizes:
              </p>
              <dl className="divide-y divide-[#DCE6FA] border-y border-[#DCE6FA]">
                {TECHNOLOGY_PRINCIPLES.map((item) => (
                  <div key={item.label} className="py-3.5 grid grid-cols-1 sm:grid-cols-12 gap-1 sm:gap-4">
                    <dt className="sm:col-span-4 font-semibold text-sm text-[#101C36]">
                      {item.label}
                    </dt>
                    <dd className="sm:col-span-8 text-sm sm:text-[15px] leading-relaxed text-[#2A3B5C]">
                      {item.text}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>

          {/* 6. Who We Serve */}
          <section className="grid grid-cols-1 md:grid-cols-12 gap-6 md:gap-10 pb-12 border-b border-[#DCE6FA]">
            <div className="md:col-span-4">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-[#101C36]">
                6. Who We Serve
              </h2>
            </div>
            <div className="md:col-span-8 space-y-4 text-[15px] leading-[1.7] text-[#2A3B5C] max-w-[70ch]">
              <p>STOQWISE is designed for:</p>
              <ul className="list-disc pl-5 space-y-1.5">
                {AUDIENCES.map((audience) => (
                  <li key={audience}>{audience}</li>
                ))}
              </ul>
              <p>
                Our primary focus is the transportation and logistics ecosystem, particularly businesses that receive, store and release parcels as part of their daily operations.
              </p>
            </div>
          </section>

          {/* 7, 8, 9. Mission, Vision, Commitment */}
          <section className="grid grid-cols-1 md:grid-cols-3 gap-6 pb-12 border-b border-[#DCE6FA]">
            <div className="bg-white border border-[#DCE6FA] rounded-xl p-6 space-y-3">
              <h2 className="text-lg font-bold text-[#101C36]">7. Our Mission</h2>
              <p className="text-[15px] leading-[1.65] text-[#2A3B5C]">
                To simplify parcel management through accessible digital technology, helping transportation businesses improve organization, record accessibility and operational efficiency.
              </p>
            </div>
            <div className="bg-white border border-[#DCE6FA] rounded-xl p-6 space-y-3">
              <h2 className="text-lg font-bold text-[#101C36]">8. Our Vision</h2>
              <p className="text-[15px] leading-[1.65] text-[#2A3B5C]">
                To contribute to a more digitally organized transportation and logistics ecosystem where parcel information is accessible, storekeeping operations are simplified and businesses can manage consignments more efficiently.
              </p>
              <p className="text-[15px] leading-[1.65] text-[#2A3B5C]">
                We envision STOQWISE becoming a trusted parcel management technology platform serving transportation businesses across Nigeria and beyond.
              </p>
            </div>
            <div className="bg-white border border-[#DCE6FA] rounded-xl p-6 space-y-3">
              <h2 className="text-lg font-bold text-[#101C36]">9. Our Commitment</h2>
              <p className="text-[15px] leading-[1.65] text-[#2A3B5C]">
                We are committed to developing practical technology that addresses real operational problems.
              </p>
              <p className="text-[15px] leading-[1.65] text-[#2A3B5C]">
                We believe the future of logistics management should not depend entirely on paper registers, disconnected communication and complicated administrative processes.
              </p>
              <p className="text-[15px] leading-[1.65] text-[#2A3B5C]">
                Our commitment is to continuous product improvement, simplicity, accessibility and dependable digital record management.
              </p>
            </div>
          </section>

          {/* 10. Founder */}
          <section id="founder" className="grid grid-cols-1 md:grid-cols-12 gap-6 md:gap-10 pb-12 border-b border-[#DCE6FA]">
            <div className="md:col-span-4 space-y-1">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-[#101C36]">
                10. Founder
              </h2>
              <p className="text-base font-bold text-[#101C36] pt-2">
                Okoro Chinecherem Wisdom
              </p>
              <p className="text-sm text-[#475569]">
                Founder, STOQWISE
              </p>
            </div>
            <div className="md:col-span-8 space-y-4 text-[15px] leading-[1.7] text-[#2A3B5C] max-w-[70ch]">
              <p>
                STOQWISE was founded by <strong className="text-[#101C36]">Okoro Chinecherem Wisdom</strong>, a Nigerian technology entrepreneur focused on developing practical digital solutions for the transportation and logistics industry.
              </p>
              <p>
                His vision for STOQWISE is to make parcel management more organized and accessible by addressing the everyday difficulties faced by transport operators and storekeepers.
              </p>
              <p>
                Through STOQWISE, he is building a technology platform focused on simplifying parcel registration, digital waybill management, storage organization and customer collection processes.
              </p>
            </div>
          </section>

          {/* 11. Official Company Information */}
          <section id="company-info" className="grid grid-cols-1 md:grid-cols-12 gap-6 md:gap-10">
            <div className="md:col-span-4">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-[#101C36]">
                11. Official Company Information
              </h2>
            </div>
            <div className="md:col-span-8">
              <dl className="divide-y divide-[#DCE6FA] border-y border-[#DCE6FA] bg-white rounded-xl overflow-hidden">
                {COMPANY_FACTS.map((fact) => (
                  <div
                    key={fact.term}
                    className="px-5 py-3.5 grid grid-cols-1 sm:grid-cols-12 gap-1 sm:gap-4"
                  >
                    <dt className="sm:col-span-5 text-sm font-semibold text-[#475569]">
                      {fact.term}
                    </dt>
                    <dd className="sm:col-span-7 text-sm font-semibold text-[#101C36]">
                      {fact.href ? (
                        <a
                          href={fact.href}
                          className="text-[#2457D6] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2457D6]"
                        >
                          {fact.value}
                        </a>
                      ) : (
                        fact.value
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>

          {/* Closing Brand Statement */}
          <div className="pt-10 border-t border-[#DCE6FA] text-center space-y-2">
            <p className="text-sm font-bold tracking-tight text-[#101C36]">STOQWISE</p>
            <p className="text-lg sm:text-xl font-semibold text-[#2A3B5C] [text-wrap:balance]">
              Simplifying Parcel Management. Connecting Transport Operations.
            </p>
            <div className="pt-4 flex flex-wrap items-center justify-center gap-4 text-sm text-[#475569]">
              <a href="/register" className="text-[#2457D6] font-semibold hover:underline">
                Register a Company
              </a>
              <span aria-hidden="true">·</span>
              <a href="/portal" className="text-[#2457D6] font-semibold hover:underline">
                Customer Portal
              </a>
            </div>
          </div>
        </article>
      </main>

      <Footer />
    </div>
  );
};
