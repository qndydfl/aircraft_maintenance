from django import forms
from django.contrib import admin
from django.core.validators import FileExtensionValidator
from django.db.models import Max
from .models import (
    Aircraft,
    ManualFile,
    AirbusManualLink,
    ManualPackage,
    ManualPackageFile,
    ManualPDFPage,
    ManualChapter,
    ManualFilePDFPage,
    CommonManualCategory,
    CommonManualFile,
    CommonManualPDFPage,
    OtherManualCategory,
    OtherManualFolder,
    OtherManualFile,
    OtherManualPDFPage,
    ReindexJob,
    ManualType,
    PortalHomeSettings,
    PortalHomeBriefingImage,
    BRIEFING_IMAGE_EXTENSIONS,
)


class MultipleBriefingImageInput(forms.ClearableFileInput):
    allow_multiple_selected = True


class MultipleBriefingImageField(forms.ImageField):
    widget = MultipleBriefingImageInput(attrs={"accept": ".jpg,.jpeg,.png,.webp"})

    def clean(self, data, initial=None):
        clean_image = super().clean
        return [clean_image(upload) for upload in (data or [])]


class PortalHomeSettingsAdminForm(forms.ModelForm):
    add_briefing_images = MultipleBriefingImageField(
        label="슬라이드 이미지 추가",
        required=False,
        validators=[FileExtensionValidator(BRIEFING_IMAGE_EXTENSIONS)],
        help_text="여러 장을 한 번에 선택하세요. 대표 이미지와 영상이 없으면 첫 장이 대표 이미지가 됩니다.",
    )

    class Meta:
        model = PortalHomeSettings
        fields = "__all__"

    def clean(self):
        data = super().clean()
        images = data.get("add_briefing_images")
        if images and not (data.get("briefing_image") or data.get("briefing_video")):
            data["briefing_image"] = images[0]
            data["add_briefing_images"] = images[1:]
        return data


class PortalHomeBriefingImageInline(admin.TabularInline):
    model = PortalHomeBriefingImage
    fields = ("image", "alt_text", "position")
    extra = 0

    def has_add_permission(self, request, obj=None):
        return False  # New images are uploaded through the multi-file field above.


@admin.register(PortalHomeSettings)
class PortalHomeSettingsAdmin(admin.ModelAdmin):
    form = PortalHomeSettingsAdminForm
    inlines = (PortalHomeBriefingImageInline,)
    list_display = ("__str__", "briefing_title", "briefing_published", "updated_at")
    fieldsets = (
        ("정비 브리핑", {
            "fields": (
                "briefing_title",
                "briefing_description",
                "briefing_image",
                "briefing_video",
                "briefing_video_layout",
                "add_briefing_images",
                "briefing_slide_interval",
                "briefing_published",
            ),
        }),
    )

    def has_add_permission(self, request):
        return super().has_add_permission(request) and not self.model.objects.exists()

    def save_related(self, request, form, formsets, change):
        super().save_related(request, form, formsets, change)
        images = form.cleaned_data.get("add_briefing_images")
        if images:
            slides = form.instance.briefing_slides
            last_position = slides.aggregate(last=Max("position"))["last"] or 0
            for position, image in enumerate(images, start=last_position + 1):
                slides.create(image=image, position=position)


@admin.register(ManualType)
class ManualTypeAdmin(admin.ModelAdmin):
    list_display = [
        "code",
        "name",
        "upload_mode",
        "sort_order",
        "is_active",
        "is_searchable",
    ]
    list_editable = ["sort_order", "is_active", "is_searchable"]
    list_filter = ["upload_mode", "is_active", "is_searchable"]
    search_fields = ["code", "name"]
    ordering = ["sort_order", "code"]
    filter_horizontal = ["aircraft"]

    def get_readonly_fields(self, request, obj=None):
        return ["code"] if obj else []


class ManualFileInline(admin.TabularInline):
    model = ManualFile
    extra = 1


@admin.register(Aircraft)
class AircraftAdmin(admin.ModelAdmin):
    list_display = ("maker", "name", "image")
    list_filter = ("maker",)
    search_fields = ("name",)
    ordering = ("maker", "name")


@admin.register(ManualFile)
class ManualFileAdmin(admin.ModelAdmin):
    list_display = [
        "aircraft",
        "manual_type",
        "file",
        "revision_no",
        "revision_date_text",
        "uploaded_at",
    ]

    list_filter = [
        "manual_type",
        "aircraft__maker",
        "aircraft",
    ]

    search_fields = [
        "aircraft__name",
        "manual_type",
    ]


@admin.register(AirbusManualLink)
class AirbusManualLinkAdmin(admin.ModelAdmin):
    list_display = (
        "aircraft",
        "manual_type",
        "title",
        "url",
    )
    list_filter = (
        "aircraft",
        "manual_type",
    )
    search_fields = (
        "aircraft__name",
        "manual_type",
        "title",
        "url",
    )


@admin.register(ManualPackage)
class ManualPackageAdmin(admin.ModelAdmin):
    list_display = [
        "aircraft",
        "manual_type",
        "zip_file",
        "revision_no",
        "revision_date_text",
        "processed",
        "uploaded_at",
    ]

    list_filter = [
        "aircraft",
        "manual_type",
        "processed",
    ]

    search_fields = [
        "aircraft__name",
        "manual_type",
    ]


@admin.register(ManualPackageFile)
class ManualPackageFileAdmin(admin.ModelAdmin):
    list_display = [
        "package",
        "relative_path",
        "extension",
        "file_size",
    ]
    list_filter = ["extension", "package__manual_type"]
    search_fields = [
        "relative_path",
        "file_name",
        "package__aircraft__name",
    ]


@admin.register(ManualChapter)
class ManualChapterAdmin(admin.ModelAdmin):
    list_display = [
        "package",
        "task",
        "subtask",
        "title",
        "pdf_relative_path",
    ]

    search_fields = [
        "task",
        "subtask",
        "title",
        "pdf_relative_path",
    ]


@admin.register(ManualPDFPage)
class ManualPDFPageAdmin(admin.ModelAdmin):
    list_display = [
        "chapter",
        "page_number",
    ]

    search_fields = [
        "chapter__task",
        "chapter__title",
        "text",
    ]


@admin.register(ManualFilePDFPage)
class ManualFilePDFPageAdmin(admin.ModelAdmin):
    list_display = [
        "manual_file",
        "page_number",
    ]

    search_fields = [
        "manual_file__aircraft__name",
        "manual_file__manual_type",
        "text",
    ]


@admin.register(CommonManualCategory)
class CommonManualCategoryAdmin(admin.ModelAdmin):
    list_display = [
        "name",
        "code",
        "order",
        "image",
    ]

    search_fields = [
        "name",
        "code",
        "description",
    ]

    ordering = [
        "order",
        "name",
    ]


@admin.register(CommonManualFile)
class CommonManualFileAdmin(admin.ModelAdmin):
    list_display = [
        "title",
        "category",
        "uploaded_at",
        "revision_no",
        "revision_date_text",
        "indexed_page_count",
    ]

    list_filter = [
        "category",
        "uploaded_at",
    ]

    search_fields = [
        "title",
        "description",
        "category__name",
    ]

    readonly_fields = [
        "uploaded_at",
    ]


@admin.register(CommonManualPDFPage)
class CommonManualPDFPageAdmin(admin.ModelAdmin):
    list_display = [
        "common_file",
        "page_number",
    ]

    list_filter = [
        "common_file__category",
    ]

    search_fields = [
        "common_file__title",
        "text",
    ]


@admin.register(OtherManualCategory)
class OtherManualCategoryAdmin(admin.ModelAdmin):
    list_display = [
        "aircraft",
        "manual_type",
        "name",
        "code",
        "created_at",
    ]
    list_filter = [
        "aircraft__maker",
        "aircraft",
        "manual_type",
    ]
    search_fields = [
        "aircraft__name",
        "manual_type",
        "name",
        "code",
        "description",
    ]
    readonly_fields = ["created_at"]


@admin.register(OtherManualFolder)
class OtherManualFolderAdmin(admin.ModelAdmin):
    list_display = [
        "category",
        "path",
        "created_at",
    ]
    list_filter = [
        "category__aircraft",
        "category__manual_type",
    ]
    search_fields = [
        "path",
        "category__aircraft__name",
        "category__manual_type",
    ]
    readonly_fields = ["created_at"]


@admin.register(OtherManualFile)
class OtherManualFileAdmin(admin.ModelAdmin):
    list_display = [
        "title",
        "category",
        "folder_path",
        "revision_no",
        "revision_date_text",
        "uploaded_at",
        "indexed_page_count",
    ]
    list_filter = [
        "category__aircraft",
        "category__manual_type",
        "uploaded_at",
    ]
    search_fields = [
        "title",
        "relative_path",
        "folder_path",
        "description",
        "category__aircraft__name",
        "category__manual_type",
    ]
    readonly_fields = ["uploaded_at"]


@admin.register(OtherManualPDFPage)
class OtherManualPDFPageAdmin(admin.ModelAdmin):
    list_display = [
        "other_file",
        "page_number",
    ]
    list_filter = [
        "other_file__category__aircraft",
        "other_file__category__manual_type",
    ]
    search_fields = [
        "other_file__title",
        "other_file__category__aircraft__name",
        "text",
    ]


@admin.register(ReindexJob)
class ReindexJobAdmin(admin.ModelAdmin):
    list_display = [
        "id",
        "target_type",
        "target_id",
        "status",
        "page_count",
        "created_at",
        "started_at",
        "finished_at",
    ]

    list_filter = [
        "target_type",
        "status",
        "created_at",
    ]

    search_fields = [
        "message",
        "target_type",
    ]

    readonly_fields = [
        "created_at",
        "started_at",
        "finished_at",
    ]


