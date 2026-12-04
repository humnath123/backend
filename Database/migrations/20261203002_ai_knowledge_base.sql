-- AI Knowledge Base Enhancement Migration
-- Adds structured knowledge base for AI context injection

-- Knowledge base categories
CREATE TABLE IF NOT EXISTS ai_knowledge_categories (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE,
    name_nepali VARCHAR(100),
    description TEXT,
    icon VARCHAR(50),
    display_order INTEGER DEFAULT 0,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Knowledge base articles
CREATE TABLE IF NOT EXISTS ai_knowledge_articles (
    id SERIAL PRIMARY KEY,
    category_id INTEGER NOT NULL REFERENCES ai_knowledge_categories(id) ON DELETE CASCADE,
    title VARCHAR(255) NOT NULL,
    title_nepali VARCHAR(255),
    content TEXT NOT NULL,
    content_nepali TEXT,
    keywords TEXT[], -- Search keywords
    tags TEXT[],
    is_published BOOLEAN DEFAULT false,
    is_featured BOOLEAN DEFAULT false,
    view_count INTEGER DEFAULT 0,
    helpful_count INTEGER DEFAULT 0,
    not_helpful_count INTEGER DEFAULT 0,
    created_by INTEGER REFERENCES users(user_id),
    updated_by INTEGER REFERENCES users(user_id),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    published_at TIMESTAMP WITH TIME ZONE
);

-- Knowledge base feedback (user ratings on articles)
CREATE TABLE IF NOT EXISTS ai_knowledge_feedback (
    id SERIAL PRIMARY KEY,
    article_id INTEGER NOT NULL REFERENCES ai_knowledge_articles(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    is_helpful BOOLEAN NOT NULL,
    comment TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (article_id, user_id)
);

-- AI conversation context injection rules
CREATE TABLE IF NOT EXISTS ai_context_rules (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE,
    description TEXT,
    trigger_keywords TEXT[], -- Keywords that trigger this context
    trigger_intents TEXT[], -- Intent categories
    knowledge_article_ids INTEGER[], -- Articles to inject
    priority INTEGER DEFAULT 0,
    is_active BOOLEAN DEFAULT true,
    max_injections_per_conversation INTEGER DEFAULT 3,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_ai_knowledge_articles_category ON ai_knowledge_articles(category_id);
CREATE INDEX IF NOT EXISTS idx_ai_knowledge_articles_published ON ai_knowledge_articles(is_published);
CREATE INDEX IF NOT EXISTS idx_ai_knowledge_articles_featured ON ai_knowledge_articles(is_featured);
CREATE INDEX IF NOT EXISTS idx_ai_knowledge_articles_keywords ON ai_knowledge_articles USING GIN(keywords);
CREATE INDEX IF NOT EXISTS idx_ai_knowledge_articles_tags ON ai_knowledge_articles USING GIN(tags);
CREATE INDEX IF NOT EXISTS idx_ai_knowledge_feedback_article ON ai_knowledge_feedback(article_id);
CREATE INDEX IF NOT EXISTS idx_ai_context_rules_active ON ai_context_rules(is_active);

-- Insert default categories
INSERT INTO ai_knowledge_categories (name, name_nepali, description, icon, display_order) VALUES
('donation_basics', 'रक्तदान कसरी गर्ने', 'Basic information about blood donation process', '🩸', 1),
('eligibility', 'योग्यता मापदण्ड', 'Who can and cannot donate blood', '✅', 2),
('preparation', 'तयारी र सावधानी', 'Before and after donation care', '📋', 3),
('blood_groups', 'रक्त समूह', 'Blood type compatibility and facts', '🧬', 4),
('emergency', 'आपतकालीन रक्त अनुरोध', 'How to request blood in emergencies', '🚨', 5),
('myths_facts', 'भ्रम र तथ्य', 'Common myths and facts about donation', '💡', 6),
('health_benefits', 'स्वास्थ्य लाभ', 'Health benefits of regular donation', '❤️', 7),
('app_features', 'एप सुविधाहरू', 'How to use eBlood app features', '📱', 8)
ON CONFLICT (name) DO NOTHING;

-- Insert sample knowledge articles
INSERT INTO ai_knowledge_articles (category_id, title, title_nepali, content, content_nepali, keywords, tags, is_published, is_featured, created_by) VALUES
(
    (SELECT id FROM ai_knowledge_categories WHERE name = 'donation_basics'),
    'How to Donate Blood',
    'रक्तदान कसरी गर्ने',
    'Blood donation is a simple, safe process that takes about 45-60 minutes. Here is the step-by-step process: 1) Registration - Provide your details and ID. 2) Medical screening - Mini physical exam (BP, Hb, weight). 3) Donation - Actual blood collection takes 8-10 minutes. 4) Refreshments - Rest and snacks for 10-15 minutes. 5) Post-care - Keep bandage on, hydrate well.',
    'रक्तदान एक सरल, सुरक्षित प्रक्रिया हो जसमा लगभग ४५-६० मिनेट लाग्छ। चरणबद्ध प्रक्रिया: १) दर्ता - आफ्नो विवरण र ID दिनुहोस्। २) चिकित्सकीय छानबिन - लघु शारीरिक परीक्षण (BP, Hb, वजन)। ३) दान - वास्तविक रक्त संग्रह ८-१० मिनेट। ४) जलपान - १०-१५ मिनेट विश्राम र खाजा। ५) दानपछि देखभाल - पट्टी राख्नुहोस्, पानी खानुहोस्।',
    ARRAY['donate', 'process', 'steps', 'how to', 'first time'],
    ARRAY['basics', 'first-time'],
    true, true, 1
),
(
    (SELECT id FROM ai_knowledge_categories WHERE name = 'eligibility'),
    'Who Can Donate Blood',
    'को रक्तदान गर्न सक्छ',
    'Basic eligibility criteria: Age 18-65 years, Weight ≥ 45kg, Hemoglobin ≥ 12.5 g/dL, Good general health, No recent illness. You CANNOT donate if: Pregnant/breastfeeding, Recent surgery, Certain medications, High-risk behaviors, Recent tattoos/piercings (6 months), HIV/Hepatitis risk.',
    'मूल योग्यता: उमेर १८-६५ वर्ष, वजन ≥ ४५ केजी, हीमोग्लोबिन ≥ १२.५ g/dL, राम्रो स्वास्थ्य, हालको बिरामी नहुने। दान गर्न सक्दैन: गर्भवती/स्तनपान, हालको सर्जरी, कतिपय औषधि, उच्च जोखिम व्यवहार, हालको ट्याटु/पियर्सिङ (६ महिना), HIV/हेपेटाइटिस जोखिम।',
    ARRAY['eligibility', 'who can donate', 'criteria', 'requirements', 'age', 'weight'],
    ARRAY['eligibility', 'requirements'],
    true, true, 1
),
(
    (SELECT id FROM ai_knowledge_categories WHERE name = 'preparation'),
    'Before Donating: Do''s and Don''ts',
    'दान गर्नु अघि: गर्नुपर्ने र नगर्नुपर्ने',
    'DO: Drink 500ml water 30 min before, Eat iron-rich meal, Get 7-8 hours sleep, Wear loose sleeves, Bring ID. DON''T: Drink alcohol 24hrs before, Smoke 2hrs before, Heavy exercise day of, Take aspirin 48hrs before (platelets), Donate on empty stomach.',
    'गर्नुपर्ने: ३० मिनेट अघि ५००ml पानी पिउनु, आयरन भरपूर खाना खानु, ७-८ घण्टा सुत्नु, ढिलो बाहुको कपडा लिनु, ID ल्याउनु। नगर्नुपर्ने: २४ घण्टा अगाडि अल्कोहल पिउनु, २ घण्टा अगाडि धुम्रपान गर्नु, भारी व्यायाम गर्नु, ४८ घण्टा अगाडि एस्पिरिन खानु (प्लेटलेट्स), खाली पेट दान गर्नु।',
    ARRAY['before donation', 'preparation', 'do', 'don''t', 'tips', 'water', 'food'],
    ARRAY['preparation', 'tips'],
    true, false, 1
),
(
    (SELECT id FROM ai_knowledge_categories WHERE name = 'preparation'),
    'After Donating: Recovery Tips',
    'दान गर्नु पछि: पुनर्स्थापना टिप्स',
    'Immediately: Rest 10-15 min, Eat snacks, Drink fluids. Next 24hrs: Extra 4 glasses water, No heavy lifting, No intense exercise, Keep bandage 4-6hrs, Avoid hot showers. Next 3 months: Iron-rich foods, Wait 90 days (whole blood) or 14 days (platelets) before next donation.',
    'तात्कालिक: १०-१५ मिनेट बसेर, खाजा खानु, तरल पिउनु। २४ घण्टा: ४ ग्लास थप पानी, भारी उठाउन नहुने, व्यायाम नगर्ने, पट्टी ४-६ घण्टा राख्ने, तातो सर नहुने। ३ महिना: आयरन भरपूर खाना, ९० दिन (सम्पूर्ण रक्त) वा १४ दिन (प्लेटलेट्स) पछि अर्को दान।',
    ARRAY['after donation', 'recovery', 'tips', 'care', 'rest'],
    ARRAY['recovery', 'post-care'],
    true, false, 1
),
(
    (SELECT id FROM ai_knowledge_categories WHERE name = 'blood_groups'),
    'Blood Type Compatibility',
    'रक्त समूह अनुकूलता',
    'Red cell compatibility: O- → All (Universal Donor), O+ → All + types, A- → A-, A+, AB-, AB+, A+ → A+, AB+, B- → B-, B+, AB-, AB+, B+ → B+, AB+, AB+ → AB+ (Universal Recipient), AB- → AB-, AB+. Plasma compatibility is REVERSE: AB → All, A → A,O, B → B,O, O → O only.',
    'रेड सेल अनुकूलता: O- → सबै (सार्वभौमिक दाता), O+ → सबै + प्रकार, A- → A-, A+, AB-, AB+, A+ → A+, AB+, B- → B-, B+, AB-, AB+, B+ → B+, AB+, AB+ → AB+ (सार्वभौमिक ग्राही), AB- → AB-, AB+। प्लाज्मा अनुकूलता उल्टो: AB → सबै, A → A,O, B → B,O, O → O मात्र।',
    ARRAY['blood type', 'compatibility', 'universal donor', 'universal recipient', 'O negative', 'AB positive'],
    ARRAY['compatibility', 'blood-groups'],
    true, true, 1
),
(
    (SELECT id FROM ai_knowledge_categories WHERE name = 'emergency'),
    'How to Request Blood in Emergency',
    'आपतकालमा रक्त कसरी माग्ने',
    'Use the SOS button in eBlood app: 1) Tap "Request Blood" → "Emergency SOS". 2) Fill patient details, blood group, units needed, hospital. 3) Add urgency level (EMERGENCY/URGENT). 4) Submit - Alerts nearby matching donors instantly. 5) Track status in real-time. For non-emergency, use regular "Request Blood" flow.',
    'eBlood एपमा SOS बटन प्रयोग गर्नुहोस्: १) "रक्त माग्नुहोस्" → "आपतकालीन SOS" थप्नुहोस्। २) बिरामीको विवरण, रक्त समूह, युनिट, अस्पताल भर्नुहोस्। ३) तत्कालता स्तर (EMERGENCY/URGENT) थप्नुहोस्। ४) पेश गर्नुहोस् - नजिकका मिल्ने दाताहरूलाई तुरुन्त सूचना। ५) रियल-टाइममा स्थिति ट्र्याक गर्नुहोस्। साधारणका लागि सामान्य "रक्त माग्नुहोस्" प्रयोग गर्नुहोस्।',
    ARRAY['emergency', 'SOS', 'request blood', 'urgent', 'how to request'],
    ARRAY['emergency', 'sos'],
    true, true, 1
),
(
    (SELECT id FROM ai_knowledge_categories WHERE name = 'myths_facts'),
    'Myth: Donating Blood Makes You Weak',
    'भ्रम: रक्तदान ले कमजोर बनाउँछ',
    'FACT: Your body replaces the fluid volume within 24-48 hours and red blood cells within 4-6 weeks. Most donors feel fine immediately after. The temporary reduction is minimal and your body compensates quickly. Regular donors often report feeling healthier.',
    'तथ्य: तपाईंको शरीर २४-४८ घण्टामा तरल मात्रा र ४-६ हप्तामा रेड सेल बदल्छ। अधिकांश दाता तुरुन्तै ठिक महसुस गर्छन्। अस्थायी कमी न्यूनतम हुन्छ र शरीर छिटो अनुकूल हुन्छ। नियमित दाता प्रायः स्वस्थ महसुस गर्छन्।',
    ARRAY['myth', 'weak', 'weakness', 'fact', 'health'],
    ARRAY['myth-busting', 'health'],
    true, false, 1
),
(
    (SELECT id FROM ai_knowledge_categories WHERE name = 'myths_facts'),
    'Myth: You Can Get Diseases from Donating',
    'भ्रम: रक्तदानबाट रोग लाग्छ',
    'FACT: All equipment is sterile, single-use, and disposed after each donation. Needles, bags, and tubing are NEVER reused. There is ZERO risk of contracting HIV, Hepatitis, or any blood-borne disease from donating. Safety protocols follow WHO and national standards.',
    'तथ्य: सबै उपकरण बाँझ, एकचोटी प्रयोग, र दानपछि फाल्ने हुन्छन्। सुई, बैग, ट्युबिङ कभै पुन:प्रयोग हुन्न। रक्तदानबाट HIV, हेपेटाइटिस, वा कुनै रक्त-जन्य रोगको जोखिम ० छ। सुरक्षा प्रोटोकल WHO र राष्ट्रिय मानकअनुसार हुन्छ।',
    ARRAY['myth', 'disease', 'HIV', 'hepatitis', 'safety', 'sterile'],
    ARRAY['myth-busting', 'safety'],
    true, false, 1
),
(
    (SELECT id FROM ai_knowledge_categories WHERE name = 'health_benefits'),
    'Health Benefits of Regular Donation',
    'नियमित रक्तदानको स्वास्थ्य लाभ',
    'Regular donation (every 3-4 months) can: 1) Reduce iron overload risk (hemochromatosis), 2) Stimulate new blood cell production, 3) Free mini health check (BP, Hb, weight), 4) Lower cardiovascular risk in some studies, 5) Burn ~650 calories per donation, 6) Psychological benefit - saving lives feels good!',
    'नियमित दान (३-४ महिनामा) ले: १) आयरन अधिकता जोखिम घटाउँछ (हेमोक्रोमैटोसिस), २) नयाँ रक्त सेल उत्पादन उत्तेजना गर्छ, ३) निःशुल्क मिनी स्वास्थ्य जाँच (BP, Hb, वजन), ४) कतिपय अध्ययनमा हृदय जोखिम घटाउँछ, ५) प्रति दान ~६५० क्यालोरी बर्न गर्छ, ६) मनोवैज्ञानिक लाभ - जीवन बचाउन राम्रो लाग्छ!',
    ARRAY['benefits', 'health', 'iron', 'heart', 'calories', 'regular donation'],
    ARRAY['health-benefits', 'motivation'],
    true, false, 1
),
(
    (SELECT id FROM ai_knowledge_categories WHERE name = 'app_features'),
    'Using eBlood: Digital Donor ID',
    'eBlood प्रयोग: डिजिटल दाता ID',
    'Your Digital Donor ID card shows: Unique Donor ID, Blood Group, QR Code for verification, Donation Count, Last Donation Date, Eligibility Status. Access via Profile → Digital ID Card. Download as PDF/Image. Share QR for instant verification at hospitals.',
    'तपाईंको डिजिटल दाता ID कार्डमा: युनिक दाता ID, रक्त समूह, सत्यापनका लागि QR कोड, दान संख्या, अन्तिम दान मिति, योग्यता स्थिति। प्रोफाइल → डिजिटल ID कार्डबाट पहुँच गर्नुहोस्। PDF/इमेजको रूपमा डाउनलोड गर्नुहोस्। अस्पतालमा तुरुन्त सत्यापनका लागि QR साझा गर्नुहोस्।',
    ARRAY['digital ID', 'donor ID', 'QR code', 'verification', 'profile'],
    ARRAY['app-features', 'digital-id'],
    true, false, 1
)
ON CONFLICT DO NOTHING;

-- Context injection rules
INSERT INTO ai_context_rules (name, description, trigger_keywords, trigger_intents, knowledge_article_ids, priority, is_active) VALUES
('donation_process', 'Inject donation process info when user asks about how to donate', ARRAY['how to donate', 'donation process', 'steps', 'first time', 'procedure'], ARRAY['donation_process'], ARRAY[1], 10, true),
('eligibility_check', 'Inject eligibility criteria when user asks if they can donate', ARRAY['can i donate', 'eligible', 'eligibility', 'requirements', 'who can', 'am i eligible'], ARRAY['eligibility'], ARRAY[2], 10, true),
('preparation_tips', 'Inject preparation tips when user asks about before donation', ARRAY['before donat', 'prepare', 'preparation', 'what to eat', 'what to do before'], ARRAY['preparation'], ARRAY[3], 8, true),
('recovery_tips', 'Inject recovery tips when user asks about after donation', ARRAY['after donat', 'recovery', 'post donation', 'care after', 'feel better'], ARRAY['preparation'], ARRAY[4], 8, true),
('blood_compatibility', 'Inject blood compatibility when user asks about blood types', ARRAY['blood type', 'compatible', 'compatibility', 'who can receive', 'universal donor', 'universal recipient'], ARRAY['blood_groups'], ARRAY[5], 9, true),
('emergency_sos', 'Inject emergency SOS info when user urgently needs blood', ARRAY['emergency', 'urgent blood', 'need blood now', 'SOS', 'urgently'], ARRAY['emergency'], ARRAY[6], 10, true),
('myth_busting', 'Inject myth-busting facts when user expresses concerns', ARRAY['weak', 'disease', 'safe', 'risk', 'harmful', 'scared', 'afraid'], ARRAY['myths_facts'], ARRAY[7, 8], 7, true),
('health_benefits', 'Inject health benefits for motivation', ARRAY['benefit', 'why donate', 'good for', 'healthy', 'advantage'], ARRAY['health_benefits'], ARRAY[9], 6, true),
('app_features_help', 'Inject app feature guidance when user asks about app', ARRAY['how to use', 'app feature', 'digital id', 'QR code', 'certificate', 'history'], ARRAY['app_features'], ARRAY[10], 5, true)
ON CONFLICT DO NOTHING;