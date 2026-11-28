# Flutter Frontend for e-Blood Backend - Opencode Prompt

## Project Overview
Create a Flutter frontend application that connects to the existing Node.js e-Blood backend API. The frontend should be developed within Android Studio and implement all backend features through REST API integration.

## Backend API Reference (from existing Node.js project)

### Base URL
`http://localhost:3000` (or Render deployed URL)

### Authentication Endpoints
- `POST /api/auth/register` - User registration
- `POST /api/auth/login` - User login
- `POST /api/auth/refresh-token` - Refresh JWT token
- `POST /api/auth/logout` - User logout

### User Endpoints
- `GET /api/users` - Get all users
- `GET /api/users/:id` - Get user by ID
- `PUT /api/users/:id` - Update user
- `DELETE /api/users/:id` - Delete user

### Donation Endpoints
- `GET /api/donations` - Get all donations
- `POST /api/donations` - Create new donation
- `GET /api/donations/:id` - Get donation by ID
- `PUT /api/donations/:id` - Update donation
- `DELETE /api/donations/:id` - Delete donation

### Blood Bank Endpoints
- `GET /api/blood-banks` - Get all blood banks
- `POST /api/blood-banks` - Create blood bank
- `GET /api/blood-banks/:id` - Get blood bank by ID

### Admin Endpoints
- `POST /api/admin/seed-admin` - Seed admin user
- Various admin routes for managing users, donations, inventory

### Error Handling
- All endpoints return appropriate HTTP status codes
- Validation errors use Joi validation
- Global error middleware in place

## Flutter Project Requirements

### 1. Project Structure
```
lib/
├── main.dart
├── config/
│   └── api_client.dart
├── models/
│   ├── user_model.dart
│   ├── donation_model.dart
│   └── blood_bank_model.dart
├── screens/
│   ├── auth/
│   │   ├── login_screen.dart
│   │   └── register_screen.dart
│   ├── home.dart
│   ├── donations/
│   │   ├── donation_list.dart
│   │   └── donation_detail.dart
│   └── blood_banks/
│       ├── blood_bank_list.dart
│       └── blood_bank_detail.dart
├── widgets/
│   ├── loading_indicator.dart
│   ├── error_widget.dart
│   └── api_response.dart
└── services/
    └── api_service.dart
```

### 2. Dependencies (pubspec.yaml)
```yaml
dependencies:
  flutter:
    sdk: flutter
  http: ^1.0.0
  shared_preferences: ^2.0.0
  jwt_decoder: ^2.0.0
  loading_animation_widget: ^2.0.0
  dropdown_search: ^5.0.6
  validatorator: ^3.0.0
  intl: ^0.18.0

dev_dependencies:
  flutter_test:
    sdk: flutter
  flutter_lints: ^3.0.0
```

### 3. API Service (lib/services/api_service.dart)
Must handle:
- Base URL configuration
- JWT token automatic inclusion in headers
- Error handling for all API responses
- Request/response interception
- Support for pagination if needed

```dart
class APIService {
  final String baseUrl = 'http://localhost:3000/api';
  final Map<String, String> _headers = {};
  
  APIService() {
    // Load token from shared_preferences
    _loadToken();
  }
  
  Future<void> _loadToken() async {
    final prefs = await sharedPreferences;
    final token = prefs.getString('jwt_token');
    if (token != null) {
      _headers['authorization'] = 'Bearer $token';
    }
  }
  
  Future<Map<String, dynamic>> get(String endpoint) async {
    final response = await http.get(
      Uri.parse('$baseUrl/$endpoint'),
      headers: _headers,
    );
    return _handleResponse(response);
  }
  
  Future<Map<String, dynamic>> post(String endpoint, Map<String, dynamic> body) async {
    final response = await http.post(
      Uri.parse('$baseUrl/$endpoint'),
      headers: _headers,
      body: json.encode(body),
    );
    return _handleResponse(response);
  }
  
  // ... put, delete methods
  
  Map<String, dynamic> _handleResponse(http.Response response) {
    switch (response.statusCode) {
      case 200:
        return json.decode(response.body);
      case 201:
        return json.decode(response.body);
      case 400:
        throw Exception(json.decode(response.body)['message']);
      case 401:
        throw Exception('Unauthorized - please login');
      case 403:
        throw Exception('Forbidden');
      case 404:
        throw Exception('Not found');
      case 500:
        throw Exception('Internal server error');
      default:
        throw Exception('Unexpected error: ${response.statusCode}');
    }
  }
}
```

### 4. Authentication Implementation
- Store JWT token in `shared_preferences`
- Automatic token refresh on session expiry
- Protected routes that check authentication
- Login/logout state management

### 5. Screen Implementations

#### Auth Screens
- **Login**: Email + password fields, login button, navigate to home
- **Register**: Full user registration form matching backend validation

#### Home Screen
- Dashboard with user info
- Quick access to donations and blood banks

#### Donation Management
- **List Donations**: Paginated list with filtering (by status, date, blood type)
- **Create Donation**: Form with all required fields from backend schema
- **Donation Details**: View full donation information

#### Blood Bank Management
- List all blood banks with location info
- Search and filter capabilities
- View blood bank details including available blood types

### 6. State Management
- Use `shared_preferences` for persistent auth state
- Use `riverpod` or `provider` for UI state
- Optimistic updates where applicable
- Local caching for frequently accessed data

### 7. Android Studio Configuration
- Open Flutter project in Android Studio
- Ensure Flutter and Dart plugins are installed
- Configure Android SDK path
- Set up device emulator or physical device
- Run `flutter pub get` to install dependencies
- Run with `flutter run` or via Android Studio run button

### 8. Backend Feature Parity Checklist

#### ✅ Authentication
- [ ] User registration with all validation
- [ ] User login with JWT generation
- [ ] Protected routes implementation
- [ ] Token storage and retrieval
- [ ] Logout functionality

#### ✅ User Management
- [ ] View user profile
- [ ] Update user information
- [ ] Admin user management

#### ✅ Donation System
- [ ] Create donation record
- [ ] View donation list with filters
- [ ] Update donation status
- [ ] Delete donation (if allowed)
- [ ] Blood type validation

#### ✅ Blood Bank Features
- [ ] Register blood bank
- [ ] View blood bank details
- [ ] Update inventory
- [ ] Available blood types display

#### ✅ Communication
- [ ] HTTP client using `http` package
- [ ] JSON serialization/deserialization
- [ ] Error handling for all API cases
- [ ] Loading and error state UI

#### ✅ Additional Features from Backend
- [ ] Rate limiting awareness (handle 429 responses)
- [ ] CORS configuration compatibility
- [ ] Helmet headers compatibility
- [ ] Swagger doc compatibility (if exposing additional endpoints)

### 9. Development Workflow
1. Start backend server: `npm start` or `node src/index.js`
2. Run Flutter: `flutter run`
3. Development cycle:
   - Modify backend → test API endpoints
   - Modify Flutter → test UI integration
   - Use `http://10.0.2.2:3000` for Android emulator localhost

### 10. Deployment Considerations
- Backend: Render.com deployment
- Frontend: Build APK/AAB with `flutter build apk`
- API endpoints should point to production backend URL
- Update base URL in `api_service.dart` for production

## Getting Started Instructions

1. **Open Android Studio**
   - Install Flutter/Dart plugins if not present
   - `File → New → New Flutter Project`

2. **Create Project**
   - Choose "Flutter Project"
   - Set project name: `e-blood-frontend`
   - Select location: `C:\Users\godav\Downloads\Backend\e_blood_flutter`

3. **Add Prompt Contents**
   - Replace the generated project files with the structure above
   - Copy `pubspec.yaml` with all dependencies
   - Copy all Dart files to `lib/` directory

4. **Configure API**
   - Update `api_service.dart` base URL
   - For local: `http://10.0.2.2:3000/api`
   - For Render: `https://your-app.onrender.com/api`

5. **Run Backend First**
   - `npm start` in the Backend directory
   - Ensure server is running on port 3000

6. **Run Flutter**
   - Connect Android device or start emulator
   - `flutter run` in the Flutter project directory

7. **Test Features**
   - Register a new user
   - Login and explore dashboard
   - Create and view donations
   - Manage blood bank information

## Notes
- All backend models/schemas should guide the Flutter model classes
- Error messages from backend should be displayed to users
- Follow Material Design guidelines for UI consistency
- Handle offline state gracefully
- Implement proper session management