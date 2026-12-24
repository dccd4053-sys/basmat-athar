import { AppSettings } from '../types/domain';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  appName: 'بصمة أثر | رفيق الإنجاز اليومي',
  teamName: 'فريق بصمة أثر',
  teamLeaderName: 'بشير العامري',
  countryName: 'اليمن',
  countryCode: 'YE',
  currencyName: 'الريال اليمني',
  currencyCode: 'YER',
  timezone: 'Asia/Aden',
  languageCode: 'ar',
  direction: 'rtl',
  dateLocale: 'ar-YE',
};

export const REGIONAL_PRESETS: Array<{
  label: string;
  countryName: string;
  countryCode: string;
  currencyName: string;
  currencyCode: string;
  timezone: string;
  dateLocale: string;
}> = [
  {
    label: 'اليمن — الريال اليمني (Asia/Aden)',
    countryName: 'اليمن',
    countryCode: 'YE',
    currencyName: 'الريال اليمني',
    currencyCode: 'YER',
    timezone: 'Asia/Aden',
    dateLocale: 'ar-YE',
  },
  {
    label: 'السعودية — الريال السعودي (Asia/Riyadh)',
    countryName: 'السعودية',
    countryCode: 'SA',
    currencyName: 'الريال السعودي',
    currencyCode: 'SAR',
    timezone: 'Asia/Riyadh',
    dateLocale: 'ar-SA',
  },
  {
    label: 'الإمارات — الدرهم الإماراتي (Asia/Dubai)',
    countryName: 'الإمارات',
    countryCode: 'AE',
    currencyName: 'الدرهم الإماراتي',
    currencyCode: 'AED',
    timezone: 'Asia/Dubai',
    dateLocale: 'ar-AE',
  },
  {
    label: 'عُمان — الريال العماني (Asia/Muscat)',
    countryName: 'عُمان',
    countryCode: 'OM',
    currencyName: 'الريال العماني',
    currencyCode: 'OMR',
    timezone: 'Asia/Muscat',
    dateLocale: 'ar-OM',
  },
  {
    label: 'مصر — الجنيه المصري (Africa/Cairo)',
    countryName: 'مصر',
    countryCode: 'EG',
    currencyName: 'الجنيه المصري',
    currencyCode: 'EGP',
    timezone: 'Africa/Cairo',
    dateLocale: 'ar-EG',
  },
];
